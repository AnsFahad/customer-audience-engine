import Link from "next/link";
import { BrandMark } from "@/components/console-shell";

export default function PrivacyPage() {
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
          Privacy Policy &amp; GDPR Data Processing Commitment
        </h1>
        <p className="text-xs font-mono text-zinc-500">Last Updated: December 2026</p>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
            1. Data Ownership &amp; Zero Cross-Tenant Sharing
          </h2>
          <p>
            All customer profiles, behavioral interactions, and campaign audiences ingested into
            PulseStack CDP remain the exclusive property of the subscribing workspace. PulseStack
            never sells, rents, or pools client customer data across workspaces.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
            2. Atomic Consent &amp; Opt-Out Suppression
          </h2>
          <p>
            When an end-customer revokes marketing consent (<code className="font-mono">consent_email = false</code>),
            PulseStack atomically suppresses active campaign memberships inside the same database
            transaction and skips suppressed profiles during outbound destination syncs.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
            3. Retention &amp; Self-Hosted BYOC Deployment
          </h2>
          <p>
            Workspaces can run inside your own VPC or Snowflake account. Expired operational
            partitions are dropped cleanly at schedule intervals without leaving unpurged dead tuples.
          </p>
        </section>
      </main>
    </div>
  );
}
