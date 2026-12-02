"use client";

// Shown on the Accounting home from 1 January while enrolled children have
// no fees for the year yet (docs/PLAN.md "Year-end rollover"). Owners/
// admins only; links to Settings > New year.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useOrg } from "../OrgContext";
import { Card } from "@/components/ui";

export function NewYearBanner() {
  const { organizationId, role } = useOrg();
  const [info, setInfo] = useState<{ year: number; childrenWithoutFees: number } | null>(null);

  useEffect(() => {
    if (role !== "ADMIN") return;
    let cancelled = false;
    fetch(`/api/organizations/${organizationId}/new-year`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && d?.available && setInfo({ year: d.year, childrenWithoutFees: d.childrenWithoutFees }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [organizationId, role]);

  if (!info || info.childrenWithoutFees === 0) return null;
  return (
    <Card className="mb-4 border-accent/40 bg-accent-soft p-4 text-sm text-accent-soft-foreground">
      <strong>{info.childrenWithoutFees}</strong> enrolled {info.childrenWithoutFees === 1 ? "child has" : "children have"} no{" "}
      {info.year} fees yet, so they won&apos;t show as owing or get reminders.{" "}
      <Link href="/dashboard/accounting/settings/new-year" className="font-medium underline">
        Start {info.year}
      </Link>
    </Card>
  );
}
