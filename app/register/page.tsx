import { Suspense } from "react";
import AuthCard from "src/components/auth/AuthCard";
import { socialProvidersEnabled } from "src/lib/auth/social-providers";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <Suspense fallback={<div style={{ padding: 24 }}>Loading...</div>}>
      <AuthCard initialTab="register" social={socialProvidersEnabled()} />
    </Suspense>
  );
}
