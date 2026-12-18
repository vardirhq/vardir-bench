//! Try the helper on a real phone or emulator, with made-up data:
//!
//!     cargo run --example helper_check -- <serial>
//!
//! It adds three made-up contacts and one made-up text message to the phone,
//! so use a test phone, never a customer's.

use std::{env, path::PathBuf};

use phonetransfer_core::helper::{self, Helper};

fn main() -> std::io::Result<()> {
    let serial = env::args().nth(1).expect("usage: helper_check <serial>");
    let adb = bench_adb::locate().expect("adb");
    let apk: PathBuf = helper::locate_apk().expect("the helper apk");

    let mut h = Helper::start(&adb, &serial, &apk)?;
    println!("before: {:?}", h.counts()?);

    let made_up = r#"{"contacts":[
      {"starred":true,"rows":[
        {"mime":"vnd.android.cursor.item/name","data1":"Test Person One","data2":"Test","data3":"Person One"},
        {"mime":"vnd.android.cursor.item/phone_v2","data1":"+47 400 00 001","data2":"2","primary":true},
        {"mime":"vnd.android.cursor.item/email_v2","data1":"one@example.com","data2":"1"},
        {"mime":"vnd.android.cursor.item/note","data1":"Café, ÆØÅ and an emoji 📱"}]},
      {"starred":false,"rows":[
        {"mime":"vnd.android.cursor.item/name","data1":"Test Person Two"},
        {"mime":"vnd.android.cursor.item/phone_v2","data1":"400 00 002","data2":"2"},
        {"mime":"vnd.android.cursor.item/organization","data1":"Example AS","data4":"Owner"}]},
      {"starred":false,"rows":[
        {"mime":"vnd.android.cursor.item/name","data1":"Test Person Three"},
        {"mime":"vnd.android.cursor.item/postal-address_v2","data1":"Storgata 1, 0155 Oslo","data2":"1"},
        {"mime":"vnd.android.cursor.item/contact_event","data1":"1990-05-17","data2":"3"},
        {"mime":"vnd.android.cursor.item/photo","photo":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="}]},
      {"starred":false,"rows":[{"mime":"vnd.android.cursor.item/sip_address","data1":"not a name"}]}
    ]}"#.as_bytes();
    println!("import made-up contacts: {:?}", h.import_contacts(made_up)?);
    println!("after: {:?}", h.counts()?);

    let contacts = h.export_contacts()?;
    println!("export: {} bytes", contacts.len());
    println!("{}", String::from_utf8_lossy(&contacts));
    println!(
        "import the export again: {:?}",
        h.import_contacts(&contacts)?
    );

    let messages = h.export_messages()?;
    println!("messages export: {}", String::from_utf8_lossy(&messages));
    let mut more: serde_json::Value = serde_json::from_slice(&messages).unwrap();
    more["messages"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({
            "address": "+4799999999", "body": "Made-up sent message", "date": 1700000000000u64,
            "date_sent": 1700000000000u64, "type": 2, "read": true, "seen": true
        }));
    let more = serde_json::to_vec(&more).unwrap();
    match h.import_messages(&more) {
        Ok(a) => println!("import messages: {a:?}"),
        Err(e) => println!("import messages failed: {e} {:?}", helper::refusal_code(&e)),
    }
    println!("sms app to restore: {:?}", h.sms_app_to_restore());
    println!("final: {:?}", h.counts()?);
    drop(h);
    println!("dropped");
    Ok(())
}
