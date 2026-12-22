import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { api, RequestError, session } from "@/api.ts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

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
      <Card>
        <CardContent>
          <form onSubmit={submit}>
            <FieldGroup>
              {step === "phone" && (
                <Field>
                  <FieldLabel htmlFor="phone">Mobile number</FieldLabel>
                  <Input id="phone" key="phone" type="tel" autoComplete="tel-national" inputMode="numeric" autoFocus required maxLength={10}
                    pattern="[6-9][0-9]{9}" title="10-digit mobile number" value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} />
                </Field>
              )}
              {step === "otp" && (
                <Field>
                  <FieldLabel htmlFor="otp">OTP sent to {phone}</FieldLabel>
                  <Input id="otp" key="otp" inputMode="numeric" autoComplete="one-time-code" autoFocus required maxLength={6} value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} />
                  <FieldDescription>Demo: no SMS is sent. Use 123456.</FieldDescription>
                </Field>
              )}
              {step === "shop" && (
                <Field>
                  <FieldLabel htmlFor="shop">Shop name</FieldLabel>
                  <Input id="shop" key="shop" autoFocus required maxLength={100} autoComplete="organization" value={shopName}
                    onChange={(e) => setShopName(e.target.value)} />
                </Field>
              )}
              {error && <FieldError>{error}</FieldError>}
              <div className="grid gap-2">
                <Button type="submit" disabled={busy}>{step === "phone" ? "Send OTP" : step === "otp" ? "Continue" : "Start"}</Button>
                {step === "otp" && (
                  <Button type="button" variant="ghost" onClick={() => { setStep("phone"); setOtp(""); setError(""); }}>Change number</Button>
                )}
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </Screen>
  );
}
