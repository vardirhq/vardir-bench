// Paired illustrations use the same projection and a different status light per role.
export function Medium({ output, image }: { output: boolean; image: boolean }) {
  const id = output ? "out" : "in";
  const color = output ? "#85adff" : "#65eac0";
  return (
    <svg aria-hidden="true" viewBox="0 0 220 142" width="210" height="138">
      <defs>
        <linearGradient id={id} x2="1" y2="1">
          <stop stopColor="#475668" />
          <stop offset=".55" stopColor="#2f3a49" />
          <stop offset="1" stopColor="#1a2230" />
        </linearGradient>
        <linearGradient id={id + "edge"}>
          <stop stopColor="#192331" />
          <stop offset=".58" stopColor="#293442" />
          <stop offset=".6" stopColor="#101823" />
          <stop offset="1" stopColor="#151d28" />
        </linearGradient>
      </defs>
      <path
        d="M13 78 91 36 207 90 131 132Z"
        fill={color}
        opacity=".08"
        stroke={color}
      />
      <g strokeLinejoin="round">
        <path
          d="M25 54v16q0 5 6 8l93 44q6 3 12 0l54-29q5-3 5-8V69Z"
          fill={"url(#" + id + "edge)"}
          stroke="#536073"
        />
        <path
          d="M26 66 129 115 194 80"
          fill="none"
          stroke={color}
          opacity=".75"
        />
        <path
          d="M30 49 84 20q6-3 12 0l93 44q12 6 0 12l-53 29q-6 3-12 0L31 61q-11-6-1-12Z"
          fill={"url(#" + id + ")"}
          stroke="#768499"
        />
        <path d="M44 55 90 30 176 70 130 95Z" fill="#151f2c" stroke="#657386" />
        <g transform="matrix(1 .47 -.94 .51 110 62)" fill="none" stroke={color}>
          {image ? (
            <g transform="translate(0 -10)">
              <path
                d="M-20-22h28l12 12v35h-40Z"
                fill="#293c51"
                strokeWidth="2"
              />
              <path d="M8-22v12h12M-11 0h22M-11 8H4" strokeWidth="2" />
            </g>
          ) : (
            <>
              <circle r="26" fill={color} fillOpacity=".13" />
              <circle r="21" opacity=".5" />
              <circle r="15" opacity=".3" />
              <circle r="8" fill={color} />
              <circle r="4" fill="#1a2430" />
              <path
                d="M-24-10A26 26 0 0 1 0-26M24 10A26 26 0 0 1 0 26"
                strokeWidth="3"
              />
            </>
          )}
        </g>
        <path
          d="m40 71 12 6"
          stroke={color}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="m152 103 25-14"
          stroke="#080f19"
          strokeWidth="5"
          strokeLinecap="round"
        />
        {[35, 90, 130, 185].map((x, i) => (
          <ellipse
            key={x}
            cx={x}
            cy={[55, 25, 100, 70][i]}
            rx="2.5"
            ry="1.4"
            fill="#9aa8ba"
          />
        ))}
      </g>
    </svg>
  );
}
