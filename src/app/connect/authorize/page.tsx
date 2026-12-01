import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { Button, Card } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { connectableSchools } from "@/lib/connector/server";
import { checkAuthorizeRequest, pickAuthorizeParams } from "@/lib/connector/authorizeRequest";
import { redirectHost, withParams } from "@/lib/connector/core";

// Claude connector approval screen (docs/PLAN.md "Claude connector").
// Claude sends the owner/admin here; they sign in, pick the school and
// approve. Only owners/admins of a school with the connector switched on
// (Settings > Claude) can approve.

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <div className="mb-6 flex flex-col items-center text-center">
        <Logo variant="icon" size={44} className="mb-4 rounded-xl" />
        <h1 className="font-display text-2xl font-semibold text-foreground">Connect an app to Crechely</h1>
      </div>
      <Card className="p-6">{children}</Card>
    </main>
  );
}

export default async function AuthorizePage({ searchParams }: Props) {
  const raw = await searchParams;
  const params = pickAuthorizeParams(raw);
  const check = await checkAuthorizeRequest(params);

  if (check.kind === "fatal") {
    return (
      <Shell>
        <p className="text-sm text-foreground">{check.message}</p>
      </Shell>
    );
  }
  if (check.kind === "redirectError") {
    redirect(withParams(check.redirectUri, { error: check.error, error_description: check.description, state: check.state }));
  }

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    const qs = new URLSearchParams(
      Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string")
    ).toString();
    redirect(`/login?callbackUrl=${encodeURIComponent(`/connect/authorize?${qs}`)}`);
  }

  const schools = await connectableSchools(userId);
  const enabled = schools.filter((s) => s.claudeConnectorEnabled);
  const host = redirectHost(check.redirectUri);

  return (
    <Shell>
      <p className="text-sm text-foreground">
        <strong>{check.client.name}</strong> wants to use Crechely as you, {session?.user?.name ?? "you"}.
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        It will send you back to <strong className="text-foreground">{host}</strong>. Only continue if you started
        this from Claude.
      </p>

      {enabled.length === 0 ? (
        <div className="mt-5 text-sm text-foreground">
          {schools.length === 0 ? (
            <p>Only a school&apos;s owners and admins can connect Claude, and this account isn&apos;t one.</p>
          ) : (
            <p>
              The Claude connector is switched off for your school. Switch it on under{" "}
              <Link href="/dashboard/accounting/settings/claude" className="font-medium text-brand hover:underline">
                Settings &gt; Claude
              </Link>
              , then add the connector in Claude again.
            </p>
          )}
          <form method="post" action="/api/connector/authorize" className="mt-5">
            <HiddenFields params={params} />
            <Button type="submit" name="decision" value="deny" variant="secondary" className="w-full">
              Go back
            </Button>
          </form>
        </div>
      ) : (
        <form method="post" action="/api/connector/authorize" className="mt-5 flex flex-col gap-4">
          <HiddenFields params={params} />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-foreground">School</legend>
            {enabled.map((s, i) => (
              <label key={s.id} className="flex items-center gap-2 text-sm text-foreground">
                <input type="radio" name="organizationId" value={s.id} defaultChecked={i === 0} required />
                {s.name}
              </label>
            ))}
          </fieldset>
          <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
            It can see what you can see in Crechely for this school and, later, record things for you. Everything it
            changes is in the activity log as done by you, via Claude. You can disconnect at any time by switching
            the connector off in Settings &gt; Claude.
          </div>
          <div className="flex gap-2">
            <Button type="submit" name="decision" value="deny" variant="secondary" className="flex-1">
              Cancel
            </Button>
            <Button type="submit" name="decision" value="approve" className="flex-1">
              Allow
            </Button>
          </div>
        </form>
      )}
    </Shell>
  );
}

function HiddenFields({ params }: { params: Record<string, string | undefined> }) {
  return (
    <>
      {Object.entries(params).map(([k, v]) =>
        typeof v === "string" ? <input key={k} type="hidden" name={k} value={v} /> : null
      )}
    </>
  );
}
