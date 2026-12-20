"use client";

import React, { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Copy, KeyRound, Loader2 } from "lucide-react";
import { api, ApiError, setStoredToken } from "@/lib/api";
import type { ApiKeyResponse, AuthSessionResponse } from "@/lib/types";
import { BrandMark } from "@/components/console-shell";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const PLANS = [
  { value: "sandbox", label: "Developer Sandbox ($0 / 1M events)" },
  { value: "growth", label: "Growth Cloud ($390 / mo · 100M events)" },
  { value: "enterprise", label: "Enterprise BYOC (1B+ events)" },
];

export default function SignupPage() {
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [plan, setPlan] = useState<"sandbox" | "growth" | "enterprise">("sandbox");
  const [submitting, setSubmitting] = useState(false);
  const [createdSession, setCreatedSession] = useState<AuthSessionResponse | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const session = await api.registerWorkspace({
        workspace_name: workspaceName,
        email,
        password,
        plan,
      });
      setStoredToken(session.access_token);
      setCreatedSession(session);
      toast.success(`Workspace "${session.workspace.name}" provisioned!`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Signup failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const copyKey = async (k: ApiKeyResponse) => {
    if (!k.plaintext_key) return;
    await navigator.clipboard.writeText(k.plaintext_key);
    toast.success(`Copied ${k.kind} key.`);
  };

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="flex h-16 items-center justify-between border-b border-zinc-200 dark:border-white/10 px-4 md:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <BrandMark />
          <span className="text-base font-semibold tracking-tight">PulseStack CDP</span>
        </Link>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Button nativeButton={false} variant="outline" size="sm" render={<Link href="/login" />}>
            Sign In
          </Button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-lg border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-sm dark:shadow-none">
          {createdSession ? (
            <CardContent className="space-y-5 p-6">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="size-6 text-emerald-500" />
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">
                    Workspace Provisioned
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Save your initial ingestion API keys now—secret keys are only shown once.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {(createdSession.initial_keys ?? []).map((k) => (
                  <div
                    key={k.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium">{k.label}</div>
                      <div className="truncate font-mono text-xs text-cyan-600 dark:text-cyan-400">
                        {k.plaintext_key ?? k.key_prefix}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Copy ${k.label}`}
                      onClick={() => void copyKey(k)}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                <Button
                  nativeButton={false}
                  render={<Link href="/console/integrations" />}
                  className="flex-1 gap-1.5 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
                >
                  <span>Connect Website SDK</span>
                  <ArrowRight className="size-4" />
                </Button>
                <Button
                  nativeButton={false}
                  variant="outline"
                  render={<Link href="/console" />}
                >
                  Open Studio
                </Button>
              </div>
            </CardContent>
          ) : (
            <>
              <CardHeader className="space-y-1.5">
                <CardTitle className="flex items-center gap-2 text-xl tracking-tight">
                  <KeyRound className="size-4 text-cyan-600 dark:text-cyan-400" />
                  <span>Create Client Workspace</span>
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500">
                  Provisions scoped API keys for your website or app.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-ws" className="text-xs">
                      Company / Store Name
                    </Label>
                    <Input
                      id="reg-ws"
                      required
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="ZeptoPay Commerce"
                      className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="reg-email" className="text-xs">
                      Work Email
                    </Label>
                    <Input
                      id="reg-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="priya@company.com"
                      className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="reg-pass" className="text-xs">
                      Password (min 8 chars)
                    </Label>
                    <Input
                      id="reg-pass"
                      type="password"
                      minLength={8}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Starting Plan</Label>
                    <Select
                      value={plan}
                      items={PLANS}
                      onValueChange={(v) =>
                        v && setPlan(v as "sandbox" | "growth" | "enterprise")
                      }
                    >
                      <SelectTrigger className="w-full border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                        {PLANS.map((p) => (
                          <SelectItem key={p.value} value={p.value}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <Button
                    type="submit"
                    disabled={submitting}
                    className="w-full gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    {submitting && <Loader2 className="size-4 animate-spin" />}
                    <span>Provision Workspace &amp; API Keys</span>
                  </Button>

                  <p className="text-[11px] text-center text-zinc-500">
                    By signing up you agree to our{" "}
                    <Link href="/terms" className="underline">
                      Terms of Service
                    </Link>{" "}
                    and{" "}
                    <Link href="/privacy" className="underline">
                      Privacy &amp; GDPR DPA
                    </Link>
                    .
                  </p>
                </form>
              </CardContent>
            </>
          )}
        </Card>
      </main>
    </div>
  );
}
