import { useEffect } from "react";
import { useApp } from "./lib/app-context";
import { go, useRoute } from "./lib/router";
import { Shell, useNav } from "./components/Shell";
import { SignIn } from "./pages/SignIn";
import { Overview } from "./pages/Overview";
import { Words } from "./pages/Words";
import { ReportDetail, Reports } from "./pages/Reports";
import { Placeholder, Practice } from "./pages/Practice";
import { Privacy, PublicPrivacy } from "./pages/Privacy";
import { Costs } from "./pages/Costs";
import { Room } from "./pages/Room";
import { Account } from "./pages/Account";

export function App() {
  const { session, t } = useApp();
  const [page = "", sub] = useRoute();
  const nav = useNav();

  // Signed-out people always land on sign-in; signed-in people skip it.
  useEffect(() => {
    if (!session && page !== "sign-in" && page !== "privacy") go("sign-in");
    if (session && (page === "sign-in" || page === "")) go("overview");
  }, [session, page]);

  if (!session) {
    if (page === "privacy") return <PublicPrivacy />;
    return <SignIn />;
  }

  let content;
  switch (page) {
    case "overview":
      content = <Overview />;
      break;
    case "words":
      content = <Words />;
      break;
    case "reports":
      content = sub ? <ReportDetail id={sub} /> : <Reports />;
      break;
    case "practice":
      content = <Practice />;
      break;
    case "profile":
      content = <Account />;
      break;
    case "join":
      content = <Room />;
      break;
    case "privacy":
      content = <Privacy />;
      break;
    case "costs":
      // Admins only: everyone else gets the same "no page here" as an unknown address.
      content = session.isAdmin ? <Costs /> : <Placeholder title={t.notFound} />;
      break;
    default: {
      const item = nav.flatMap((g) => g.items).find((i) => i.path === page);
      content = item ? <Placeholder title={item.label} /> : <Placeholder title={t.notFound} />;
    }
  }

  return <Shell current={page}>{content}</Shell>;
}
