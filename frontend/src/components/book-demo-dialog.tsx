"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { CalendarCheck, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const VOLUME_OPTIONS = [
  { value: "Under 10M / mo", label: "Under 10M events / mo" },
  { value: "10M - 100M / mo", label: "10M - 100M events / mo" },
  { value: "100M - 1B / mo", label: "100M - 1B events / mo" },
  { value: "1B+ / mo (Enterprise)", label: "1B+ events / mo (Enterprise)" },
];

const USE_CASE_OPTIONS = [
  { value: "Composable CDP & Segmentation", label: "Composable CDP & Audience Builder" },
  { value: "Real-Time Streaming OLAP", label: "Real-Time Funnels (Pinot + Kafka)" },
  { value: "Snowflake Reverse-ETL", label: "Warehouse Scoring & Reverse-ETL" },
  { value: "GDPR Consent Governance", label: "Transactional Consent Governance" },
];

export function BookDemoDialog({
  open,
  onOpenChange,
  defaultPlan,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  defaultPlan?: string;
}) {
  const [fullName, setFullName] = useState("");
  const [workEmail, setWorkEmail] = useState("");
  const [company, setCompany] = useState("");
  const [volume, setVolume] = useState("10M - 100M / mo");
  const [useCase, setUseCase] = useState("Composable CDP & Segmentation");
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          workEmail,
          company,
          monthlyEvents: volume,
          useCase: defaultPlan ? `${useCase} (${defaultPlan})` : useCase,
        }),
      });
      const body = (await res.json()) as { leadId?: string; detail?: string; message?: string };
      if (!res.ok) {
        toast.error(body.detail ?? "Could not submit demo request.");
        return;
      }
      setSubmittedId(body.leadId ?? "confirmed");
      toast.success(body.message ?? "Demo request confirmed.");
    } catch {
      toast.error("Network error while submitting request.");
    } finally {
      setSubmitting(false);
    }
  };

  const resetAndClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSubmittedId(null);
      setFullName("");
      setWorkEmail("");
      setCompany("");
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={resetAndClose}>
      <DialogContent className="sm:max-w-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50">
        {submittedId ? (
          <div className="py-6 text-center space-y-4">
            <div className="mx-auto flex size-12 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10">
              <CheckCircle2 className="size-6 text-emerald-500" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-semibold tracking-tight">
                Architecture Demo Requested
              </h3>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Ref <code className="font-mono text-xs">{submittedId}</code> — confirmation sent to{" "}
                <span className="font-medium">{workEmail}</span>.
              </p>
            </div>
            <Button
              onClick={() => resetAndClose(false)}
              className="bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              Done
            </Button>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 tracking-tight">
                <CalendarCheck className="size-4 text-cyan-500" />
                <span>
                  {defaultPlan
                    ? `Get Started — ${defaultPlan}`
                    : "Book a Live Architecture Demo"}
                </span>
              </DialogTitle>
              <DialogDescription className="text-xs text-zinc-600 dark:text-zinc-400">
                14x storage reduction with sub-second audience queries.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 pt-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="demo-name" className="text-xs">
                    Full Name
                  </Label>
                  <Input
                    id="demo-name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Priya Nair"
                    className="border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="demo-company" className="text-xs">
                    Company
                  </Label>
                  <Input
                    id="demo-company"
                    required
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="ZeptoPay Commerce"
                    className="border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="demo-email" className="text-xs">
                  Work Email
                </Label>
                <Input
                  id="demo-email"
                  type="email"
                  required
                  value={workEmail}
                  onChange={(e) => setWorkEmail(e.target.value)}
                  placeholder="priya@company.com"
                  className="border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Monthly Event Volume</Label>
                  <Select
                    value={volume}
                    items={VOLUME_OPTIONS}
                    onValueChange={(v) => v !== null && setVolume(v)}
                  >
                    <SelectTrigger className="w-full border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950">
                      {VOLUME_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Primary Use Case</Label>
                  <Select
                    value={useCase}
                    items={USE_CASE_OPTIONS}
                    onValueChange={(v) => v !== null && setUseCase(v)}
                  >
                    <SelectTrigger className="w-full border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950">
                      {USE_CASE_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <Button
                type="submit"
                disabled={submitting}
                className="w-full gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                {submitting && <Loader2 className="size-4 animate-spin" />}
                <span>{submitting ? "Scheduling..." : "Schedule Walkthrough"}</span>
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
