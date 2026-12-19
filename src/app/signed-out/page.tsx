import { ButtonLink } from "@/components/ui/button";

export default function SignedOutPage() {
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
          <ButtonLink variant="primary" href="/">
            Return to preview
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
