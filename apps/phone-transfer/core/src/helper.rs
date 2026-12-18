//! Contacts and text messages, which adb cannot reach by itself, go through a
//! small helper app (`apps/helper-android`) that is installed for the transfer
//! and removed again afterwards.
//!
//! Bench starts the helper with a token made for this session and talks to it
//! through `adb forward`, one request per connection:
//!
//! ```text
//! request:  "<token> <command> <body length>\n" then the body
//! reply:    "ok <length>\n" then the body, or "error <code> <message>\n"
//! ```
//!
//! The helper has no internet permission and answers only connections that
//! come through adb. What it exports goes straight from one phone's reply into
//! the other phone's request: it is held in memory, never written to the stick
//! or the PC, and never read by Bench beyond passing it along.

use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    sync::OnceLock,
    thread,
    time::{Duration, Instant},
};

use bench_adb::Adb;
use serde_json::Value;

pub const PACKAGE: &str = "dev.madsens.phonetransfer.helper";
const SERVICE: &str = "dev.madsens.phonetransfer.helper/.HelperService";
const SOCKET: &str = "localabstract:bench-phone-helper";
const SMS_ROLE: &str = "android.app.role.SMS";

static APK: OnceLock<PathBuf> = OnceLock::new();

/// Where Bench keeps the helper on the stick. Set once at startup.
pub fn set_apk(path: PathBuf) {
    let _ = APK.set(path);
}

/// The helper app to install: the stick's copy, else the one in this repo.
pub fn locate_apk() -> Option<PathBuf> {
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("../helper/phone-helper.apk");
    APK.get()
        .cloned()
        .into_iter()
        .chain(std::env::var_os("BENCH_PHONE_HELPER").map(PathBuf::from))
        .chain([dev])
        .find(|p| p.is_file())
}

/// What a phone has, as the helper counts it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Counts {
    /// Contacts kept only on the phone or its SIM: these are copied.
    pub contacts: usize,
    /// Contacts in accounts that sync them, by account type, most first.
    /// They return when the customer signs in on the new phone.
    pub contacts_elsewhere: Vec<(String, usize)>,
    pub messages: usize,
}

/// How an import went.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Added {
    pub added: usize,
    pub already: usize,
    pub failed: usize,
}

/// The account a contact can live in, as a customer would name it.
pub fn account_name(account_type: &str) -> String {
    match account_type {
        "com.google" => "Google".into(),
        "com.osp.app.signin" => "Samsung account".into(),
        "com.whatsapp" | "com.whatsapp.w4b" => "WhatsApp".into(),
        "org.telegram.messenger" => "Telegram".into(),
        "org.thoughtcrime.securesms" => "Signal".into(),
        "com.viber.voip" => "Viber".into(),
        "com.skype.contacts.sync" | "com.skype.raider" => "Skype".into(),
        "com.microsoft.office.outlook.USER_ACCOUNT"
        | "com.android.exchange"
        | "com.google.android.gm.exchange" => "Outlook or Exchange".into(),
        "com.xiaomi" => "Xiaomi account".into(),
        "com.huawei.hwid" => "Huawei ID".into(),
        other => other.rsplit('.').next().unwrap_or(other).to_string(),
    }
}

/// A failure the helper reported, by its code ("not-sms-app", "no-permission"…).
#[derive(Debug)]
pub struct Refused {
    pub code: String,
    pub message: String,
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

impl std::error::Error for Refused {}

/// The helper's code for a failed call, if the helper itself refused it.
pub fn refusal_code(e: &io::Error) -> Option<&str> {
    e.get_ref()
        .and_then(|inner| inner.downcast_ref::<Refused>())
        .map(|r| r.code.as_str())
}

/// The helper, running on one phone. Dropping it says goodbye, removes the
/// port forward, gives the SMS role back if it was taken, and uninstalls the
/// helper: the phone is left as it was.
pub struct Helper {
    adb: Adb,
    serial: String,
    port: u16,
    token: String,
    sdk: u32,
    /// The phone's own SMS app, while the helper holds the role.
    sms_app_before: Option<String>,
}

impl Helper {
    /// Install and start the helper on `serial`, and wait until it answers.
    pub fn start(adb: &Adb, serial: &str, apk: &Path) -> io::Result<Helper> {
        let sdk = adb
            .getprop(serial, "ro.build.version.sdk")
            .trim()
            .parse()
            .unwrap_or(0);
        // An older copy (a cable pulled last time) may be signed differently.
        let _ = adb.run(&["-s", serial, "uninstall", PACKAGE]);
        // -g grants the contacts, SMS and notification permissions up front.
        adb.run(&["-s", serial, "install", "-g", &apk.to_string_lossy()])?;

        let token = new_token()?;
        let start = if sdk >= 26 {
            "start-foreground-service"
        } else {
            "startservice"
        };
        let mut helper = Helper {
            adb: adb.clone(),
            serial: serial.to_string(),
            port: 0,
            token,
            sdk,
            sms_app_before: None,
        };
        adb.shell(
            serial,
            &["am", start, "-n", SERVICE, "--es", "token", &helper.token],
        )?;
        let port = adb.run(&["-s", serial, "forward", "tcp:0", SOCKET])?;
        helper.port = port
            .trim()
            .parse()
            .map_err(|_| io::Error::other(format!("adb forward said {port:?}")))?;

        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            match helper.call("hello", &[]) {
                Ok(_) => return Ok(helper),
                Err(e) if Instant::now() > deadline => return Err(e),
                Err(_) => thread::sleep(Duration::from_millis(300)),
            }
        }
    }

    fn call(&self, command: &str, body: &[u8]) -> io::Result<Vec<u8>> {
        let mut stream = TcpStream::connect(("127.0.0.1", self.port))?;
        stream.set_read_timeout(Some(Duration::from_secs(600)))?;
        stream.write_all(format!("{} {command} {}\n", self.token, body.len()).as_bytes())?;
        stream.write_all(body)?;
        stream.flush()?;

        let mut reader = BufReader::new(stream);
        let mut status = String::new();
        reader.read_line(&mut status)?;
        let status = status.trim_end();
        if let Some(length) = status.strip_prefix("ok ") {
            let length: usize = length
                .parse()
                .map_err(|_| io::Error::other("the helper's reply was cut short"))?;
            let mut out = vec![0; length];
            reader.read_exact(&mut out)?;
            Ok(out)
        } else if let Some(rest) = status.strip_prefix("error ") {
            let (code, message) = rest.split_once(' ').unwrap_or((rest, ""));
            Err(io::Error::other(Refused {
                code: code.into(),
                message: message.into(),
            }))
        } else {
            // adb accepts the forward before the helper listens, then hangs up.
            Err(io::Error::new(
                io::ErrorKind::ConnectionAborted,
                "the helper did not answer",
            ))
        }
    }

    fn call_json(&self, command: &str, body: &[u8]) -> io::Result<Value> {
        serde_json::from_slice(&self.call(command, body)?).map_err(io::Error::other)
    }

    pub fn counts(&self) -> io::Result<Counts> {
        let v = self.call_json("counts", &[])?;
        let n = |v: &Value| v.as_u64().unwrap_or(0) as usize;
        let mut elsewhere: Vec<(String, usize)> = v["contacts"]["elsewhere"]
            .as_object()
            .map(|m| m.iter().map(|(k, v)| (k.clone(), n(v))).collect())
            .unwrap_or_default();
        elsewhere.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        Ok(Counts {
            contacts: n(&v["contacts"]["copy"]),
            contacts_elsewhere: elsewhere,
            messages: n(&v["messages"]),
        })
    }

    /// The phone-only contacts, as the helper exports them. Opaque: pass it
    /// to [`Helper::import_contacts`] on the other phone.
    pub fn export_contacts(&self) -> io::Result<Vec<u8>> {
        self.call("export-contacts", &[])
    }

    pub fn import_contacts(&self, export: &[u8]) -> io::Result<Added> {
        added(&self.call_json("import-contacts", export)?)
    }

    pub fn export_messages(&self) -> io::Result<Vec<u8>> {
        self.call("export-messages", &[])
    }

    /// Write messages from [`Helper::export_messages`]. Android lets only the
    /// default SMS app do that, so the helper takes the role for the moment
    /// and gives it straight back.
    pub fn import_messages(&mut self, export: &[u8]) -> io::Result<Added> {
        // Handed back whether or not taking it worked: a phone that refused
        // halfway must not be left without its own app.
        let result = self
            .take_sms_role()
            .and_then(|()| self.call_json("import-messages", export))
            .and_then(|v| added(&v));
        let restored = self.give_back_sms_role();
        let result = result?;
        restored?;
        Ok(result)
    }

    fn sms_app(&self) -> io::Result<bool> {
        Ok(self.call_json("hello", &[])?["sms_app"].as_bool() == Some(true))
    }

    fn take_sms_role(&mut self) -> io::Result<()> {
        if self.sms_app()? {
            return Ok(());
        }
        let before = if self.sdk >= 29 {
            let out = self.shell_twice(&["cmd", "role", "get-role-holders", SMS_ROLE])?;
            out.lines()
                .map(str::trim)
                .find(|l| !l.is_empty())
                .unwrap_or("")
                .to_string()
        } else {
            let out =
                self.shell_twice(&["settings", "get", "secure", "sms_default_application"])?;
            out.trim().trim_matches('"').to_string()
        };
        self.sms_app_before = Some(if before == "null" {
            String::new()
        } else {
            before
        });
        self.set_sms_app(PACKAGE)?;

        let deadline = Instant::now() + Duration::from_secs(5);
        while !self.sms_app()? {
            if Instant::now() > deadline {
                return Err(io::Error::other(Refused {
                    code: "not-sms-app".into(),
                    message: "The phone did not let the helper write messages.".into(),
                }));
            }
            thread::sleep(Duration::from_millis(250));
        }
        Ok(())
    }

    fn set_sms_app(&self, package: &str) -> io::Result<()> {
        if self.sdk >= 29 {
            self.shell_twice(&["cmd", "role", "add-role-holder", SMS_ROLE, package])?;
        } else {
            self.shell_twice(&[
                "settings",
                "put",
                "secure",
                "sms_default_application",
                package,
            ])?;
            // Before Android 10 the setting alone is not enough to write.
            self.shell_twice(&["appops", "set", package, "WRITE_SMS", "allow"])?;
        }
        Ok(())
    }

    /// For the commands that move the SMS role: one that fails is tried once
    /// more, since leaving the role with the helper is the worse outcome.
    fn shell_twice(&self, args: &[&str]) -> io::Result<String> {
        self.adb.shell(&self.serial, args).or_else(|_| {
            thread::sleep(Duration::from_millis(500));
            self.adb.shell(&self.serial, args)
        })
    }

    /// Hand the SMS role back to the phone's own app. Kept to try again (when
    /// the helper is dropped) if this fails.
    fn give_back_sms_role(&mut self) -> io::Result<()> {
        let before = match self.sms_app_before.as_deref() {
            None => return Ok(()),
            Some(b) if b.is_empty() || b == PACKAGE => {
                self.sms_app_before = None;
                return Ok(());
            }
            Some(b) => b.to_string(),
        };
        self.set_sms_app(&before)?;
        self.sms_app_before = None;
        Ok(())
    }

    /// The phone's usual SMS app, if the helper still holds its role. Bench
    /// shows this when handing back failed, so the technician can fix it.
    pub fn sms_app_to_restore(&self) -> Option<&str> {
        self.sms_app_before.as_deref().filter(|p| !p.is_empty())
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.give_back_sms_role();
        if self.port != 0 {
            let _ = self.call("bye", &[]);
            let port = format!("tcp:{}", self.port);
            let _ = self
                .adb
                .run(&["-s", &self.serial, "forward", "--remove", &port]);
        }
        let _ = self.adb.run(&["-s", &self.serial, "uninstall", PACKAGE]);
    }
}

fn added(v: &Value) -> io::Result<Added> {
    let n = |k: &str| v[k].as_u64().map(|n| n as usize);
    match (n("added"), n("already"), n("failed")) {
        (Some(added), Some(already), Some(failed)) => Ok(Added {
            added,
            already,
            failed,
        }),
        _ => Err(io::Error::other("the helper's reply made no sense")),
    }
}

fn new_token() -> io::Result<String> {
    let mut bytes = [0u8; 24];
    getrandom::getrandom(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A helper that answers one connection with `reply`, after checking the request.
    fn helper_answering(reply: &'static [u8], expect: &'static str) -> Helper {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert_eq!(line, expect);
            let mut stream = reader.into_inner();
            stream.write_all(reply).unwrap();
        });
        Helper {
            adb: bench_adb::locate_system().unwrap_or_else(|| bench_adb::Adb::at("adb".into())),
            serial: "test".into(),
            port,
            token: "t0k3n".into(),
            sdk: 34,
            sms_app_before: None,
        }
    }

    fn quiet(mut h: Helper) {
        h.port = 0;
        std::mem::forget(h);
    }

    #[test]
    fn counts_are_read_and_accounts_sorted() {
        let body = br#"{"contacts":{"copy":12,"elsewhere":{"com.whatsapp":40,"com.google":300}},"messages":1200}"#;
        let mut reply = format!("ok {}\n", body.len()).into_bytes();
        reply.extend_from_slice(body);
        let h = helper_answering(Box::leak(reply.into_boxed_slice()), "t0k3n counts 0\n");
        let counts = h.counts().unwrap();
        assert_eq!(counts.contacts, 12);
        assert_eq!(counts.messages, 1200);
        assert_eq!(
            counts.contacts_elsewhere,
            vec![("com.google".into(), 300), ("com.whatsapp".into(), 40)]
        );
        quiet(h);
    }

    #[test]
    fn a_refusal_keeps_its_code() {
        let h = helper_answering(
            b"error not-sms-app The helper is not the default SMS app.\n",
            "t0k3n import-messages 2\n",
        );
        let e = h.call("import-messages", b"{}").unwrap_err();
        assert_eq!(refusal_code(&e), Some("not-sms-app"));
        quiet(h);
    }

    #[test]
    fn accounts_get_names_people_know() {
        assert_eq!(account_name("com.google"), "Google");
        assert_eq!(account_name("com.osp.app.signin"), "Samsung account");
        assert_eq!(account_name("net.example.sync"), "sync");
    }
}
