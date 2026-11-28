import { Suspense } from "react";
import { connection } from "next/server";
import InstagramTestDashboard from "@/components/instagram/InstagramTestDashboard";
import { requireAdmin } from "@/lib/auth/admin";
import { instagramProviderManager } from "@/lib/instagram/providers/instance";

async function InstagramTestContent() {
  await connection();
  await requireAdmin();
  return (
    <main className="instagram-test-page">
      <InstagramTestDashboard
        initialDashboard={instagramProviderManager.getDashboardState()}
      />
    </main>
  );
}

function InstagramTestLoading() {
  return (
    <main className="admin-loading" aria-label="Loading Instagram test dashboard">
      <span className="loading-spinner" />
      <p>Loading Instagram test dashboard…</p>
    </main>
  );
}

export default function InstagramTestPage() {
  return (
    <Suspense fallback={<InstagramTestLoading />}>
      <InstagramTestContent />
    </Suspense>
  );
}
