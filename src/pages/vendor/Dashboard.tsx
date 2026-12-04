import { PageHeader, StatCard } from "@/components/RoleLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useDriverSummary } from "@/lib/queries";
import { useAuth } from "@/hooks/useAuth";
import { ExpiringDocsCard } from "@/components/ExpiringDocsCard";
import { CheckCircle2, Users, Radio, FileCheck, Wallet } from "lucide-react";

export default function VendorDashboard() {
  const { profile } = useAuth();
  // All numbers come from the server, counted over the whole fleet.
  const { data: summary } = useDriverSummary();
  const counts = summary?.drivers ?? { total: 0, active: 0, online: 0, pending: 0, pendingKyc: 0, blacklisted: 0 };
  const active = counts.active;
  const online = counts.online;
  const pendingKyc = counts.pendingKyc;
  const totalEarnings = summary?.earnings.total ?? 0;
  const top = summary?.top ?? [];
  return (
    <div>
      <PageHeader title="Fleet overview" description={`${profile?.full_name ?? "Your fleet"} · operational health at a glance.`} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StatCard label="Active drivers" value={active} hint={`of ${counts.total} total`} icon={Users} />
        <StatCard label="Online now" value={online} hint="Available for rides" icon={Radio} />
        <StatCard label="Pending approval" value={pendingKyc} accent icon={FileCheck} />
        <StatCard label="Earnings · completed" value={`₹${(totalEarnings / 1000).toFixed(1)}k`} icon={Wallet} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="shadow-card">
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Users className="h-4 w-4 text-gold" /> Fleet status</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Total drivers" value={counts.total} />
            <Row label="Active" value={active} />
            <Row label="Online now" value={online} />
            <Row label="Pending approval" value={pendingKyc} />
            <Row label="Blacklisted" value={counts.blacklisted} />
          </CardContent>
        </Card>

        <div className="lg:col-span-2"><ExpiringDocsCard /></div>

        <Card className="shadow-card">
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-success" /> Top performers</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {top.length === 0 && <div className="text-sm text-muted-foreground text-center py-6">No completed rides yet.</div>}
            {top.map((d, i) => (
              <div key={d.id} className="flex items-center gap-3 p-3 rounded-md bg-secondary text-sm">
                <div className="h-8 w-8 rounded-full bg-foreground text-background flex items-center justify-center text-xs font-bold">{i + 1}</div>
                <div className="flex-1">
                  <div className="font-medium">{d.fullName}</div>
                  <div className="text-xs text-muted-foreground">{d.rides} rides · ⭐ {(d.rating ?? 0).toFixed(1)}</div>
                </div>
                <div className="font-semibold">₹{d.earnings.toLocaleString()}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-center justify-between border-b last:border-0 pb-2 last:pb-0"><span className="text-muted-foreground">{label}</span><span className="font-medium">{value}</span></div>;
}
