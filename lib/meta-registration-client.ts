// One isolated registration pixel only. No remote script, page views, auto matching or callback URL.
export function requestMetaRegistration(response: Response) {
  try {
    if (typeof window === "undefined" || window.location.origin !== "https://helchang.com" ||
        !response.ok || response.headers.get("X-Gym-Meta-Ready") !== "1") return;
    void fetch("/api/signup/meta-registration", {
      method: "POST",
      headers: { "X-Gym-Meta-Ready": "1" },
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      keepalive: true,
    }).then(async result => {
      if (result.status !== 200) return;
      const body = await result.json();
      if (typeof body?.eventId !== "string" ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(body.eventId)) return;
      const pixel = new Image(1, 1);
      pixel.referrerPolicy = "no-referrer";
      pixel.src = "https://www.facebook.com/tr/?id=4540168656127682&ev=CompleteRegistration&noscript=1&dl=https%3A%2F%2Fhelchang.com%2F&eid=" + body.eventId;
    }).catch(() => { /* A blocked pixel must not change authentication or trigger a retry. */ });
  } catch { /* Unsupported browser: skip measurement. */ }
}
