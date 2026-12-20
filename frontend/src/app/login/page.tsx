"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Loader2, Lock } from "lucide-react";
import { api, ApiError, setStoredToken } from "@/lib/api";
import { BrandMark } from "@/components/console-shell";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const session = await api.loginWorkspace({ email, password });
      setStoredToken(session.access_token);
      toast.success(`Signed in to ${session.workspace.name}.`);
      router.push("/console");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Sign-in failed.");
    } finally {
      setSubmitting(false);
    }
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
          <Button nativeButton={false} variant="outline" size="sm" render={<Link href="/signup" />}>
            Create Workspace
          </Button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-md border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-sm dark:shadow-none">
          <CardHeader className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-xl tracking-tight">
              <Lock className="size-4 text-cyan-600 dark:text-cyan-400" />
              <span>Sign In to Workspace</span>
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400">
              Access audiences, API keys, and destinations.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="login-email" className="text-xs">
                  Work Email
                </Label>
                <Input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="founder@company.com"
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="login-pass" className="text-xs">
                  Password
                </Label>
                <Input
                  id="login-pass"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="********"
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                />
              </div>

              <Button
                type="submit"
                disabled={submitting}
                className="w-full gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                {submitting && <Loader2 className="size-4 animate-spin" />}
                <span>Sign In</span>
              </Button>
            </form>

            <div className="border-t border-zinc-200 dark:border-white/10 pt-4 text-center space-y-2">
              <p className="text-xs text-zinc-500">
                Or preview without registering:
              </p>
              <Button
                nativeButton={false}
                variant="outline"
                render={<Link href="/console" />}
                className="w-full gap-1.5 border-zinc-200 dark:border-white/10"
              >
                <span>Open Public Sandbox Console</span>
                <ArrowRight className="size-3.5" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
