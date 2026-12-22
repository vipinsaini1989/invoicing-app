import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { api, RequestError, session } from "../api.ts";
import { ErrorText, Screen } from "../ui.tsx";

type Step = "phone" | "otp" | "shop";

export function Login() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [shopName, setShopName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (step === "phone") {
        await api.requestOtp(phone);
        setStep("otp");
        return;
      }
      const { token } = await api.login({ phone, otp, shopName: step === "shop" ? shopName : undefined });
      session.set(token);
      navigate("/invoices", { replace: true });
    } catch (err) {
      if (err instanceof RequestError && err.code === "shop_name_required") setStep("shop");
      else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen title="Make an invoice in a minute">
      <form className="card" onSubmit={submit}>
        {step === "phone" && (
          <label>
            Mobile number
            <input key="phone" type="tel" autoComplete="tel-national" inputMode="numeric" autoFocus required maxLength={10}
              pattern="[6-9][0-9]{9}" title="10-digit mobile number" value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} />
          </label>
        )}
        {step === "otp" && (
          <>
            <label>
              OTP sent to {phone}
              <input key="otp" inputMode="numeric" autoComplete="one-time-code" autoFocus required maxLength={6} value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} />
            </label>
            <p className="muted small">Demo: no SMS is sent. Use 123456.</p>
          </>
        )}
        {step === "shop" && (
          <label>
            Shop name
            <input key="shop" autoFocus required maxLength={100} autoComplete="organization" value={shopName}
              onChange={(e) => setShopName(e.target.value)} />
          </label>
        )}
        <ErrorText>{error}</ErrorText>
        <button disabled={busy}>{step === "phone" ? "Send OTP" : step === "otp" ? "Continue" : "Start"}</button>
        {step === "otp" && (
          <button type="button" className="plain" onClick={() => { setStep("phone"); setOtp(""); setError(""); }}>Change number</button>
        )}
      </form>
    </Screen>
  );
}
