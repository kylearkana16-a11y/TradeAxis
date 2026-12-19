import { AccountDetailView } from "@/components/accounts/account-detail-view";

/** Owner-added accounts live in the browser, so the view resolves the id on the client. */
export default async function AccountPage({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  return <AccountDetailView key={accountId} accountId={accountId} />;
}
