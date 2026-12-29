import { expect, it, vi } from "vitest";
import { approve } from "../src/approval.ts";

it("requires the single correct entry before mode and defaults to deny", async () => {
  let displayed = "";
  const prompt = vi.fn(async () => "invalid");
  const signal = new AbortController().signal;
  const expires = Date.now() + 300000;
  const send = (code: string) => {
    displayed = code;
  };
  const accepted = vi.fn();
  expect(await approve(prompt, signal, expires, send, () => true, accepted)).toBe(
    "wrong-code",
  );
  expect(accepted).not.toHaveBeenCalled();
  expect(prompt).toHaveBeenCalledExactlyOnceWith("code", signal);
  expect(/^\d{4}$/.test(displayed)).toBe(true);
  expect(
    await approve(
      async (step) => (step === "code" ? displayed : ""),
      signal,
      expires,
      send,
      () => true,
      accepted,
    ),
  ).toBe("denied");
  expect(accepted).toHaveBeenCalledOnce();
});

it.each(["disconnect", "timeout", "expiry", "abort"] as const)(
  "rejects late mode after %s",
  async (reason) => {
    vi.useFakeTimers();
    try {
      let displayed = "",
        connected = true;
      const controller = new AbortController();
      const expires = Date.now() + (reason === "expiry" ? 100 : 300000);
      const result = await approve(
        async (step) => {
          if (step === "code") return displayed;
          if (reason === "abort") controller.abort();
          if (reason === "disconnect") connected = false;
          if (reason === "timeout") vi.advanceTimersByTime(60000);
          if (reason === "expiry") vi.advanceTimersByTime(100);
          return "type";
        },
        controller.signal,
        expires,
        (code) => {
          displayed = code;
        },
        () => connected,
        vi.fn(),
      );
      expect(result).toBe(
        {
          disconnect: "phone-left",
          timeout: "timeout",
          expiry: "timeout",
          abort: "stopped",
        }[reason],
      );
    } finally {
      vi.useRealTimers();
    }
  },
);
