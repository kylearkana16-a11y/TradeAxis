import { notFound } from "next/navigation";

/** Shows the not-found page inside the app shell for every unknown address. */
export default function UnknownPage() {
  notFound();
}
