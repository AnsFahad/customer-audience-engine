import Link from "next/link";
import { BrandMark } from "@/components/console-shell";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="flex h-16 items-center justify-between border-b border-zinc-200 dark:border-white/10 px-4 md:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <BrandMark />
          <span className="text-base font-semibold tracking-tight">PulseStack CDP</span>
        </Link>
        <Link href="/" className="text-sm text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-50">
          &lt;- Back to Home
        </Link>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-12 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
          Terms of Service
        </h1>
        <p className="text-xs font-mono text-zinc-500">Last Updated: December 2026</p>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
            1. Platform Usage &amp; Event Quotas
          </h2>
          <p>
            Subscriptions are metered transparently by monthly ingested event volume and active
            workspace features rather than per-tracked-user penalties. Sandbox workspaces are
            intended for development and evaluation.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
            2. Client Compliance Responsibility
          </h2>
          <p>
            Subscribing businesses warrant that behavioral and order events sent via the JavaScript
            SDK or ecommerce webhooks are collected with appropriate user notice and lawful consent.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
            3. Service Level &amp; Idempotent Processing
          </h2>
          <p>
            Ingestion APIs deduplicate retries by <code className="font-mono">event_key</code>.
            For Enterprise BYOC deployments, uptime SLAs are governed by your dedicated master
            services agreement.
          </p>
        </section>
      </main>
    </div>
  );
}
