import { redirect } from "next/navigation";
import { PERSONAL } from "@/lib/mode";
import { ReturnToPreview } from "@/components/layout/return-to-preview";

export default function SignedOutPage() {
  if (PERSONAL) redirect("/login");
  return (
    <main className="main p-5">
      <div className="sidebar-signout">
        <div className="panel signout-card">
          <div className="report-brand">AXIS</div>
          <h1>Preview session ended</h1>
          <p>
            This is a UI prototype, not an authenticated Supabase session. A real logout will be connected to
            authentication during application development.
          </p>
          <ReturnToPreview />
        </div>
      </div>
    </main>
  );
}
