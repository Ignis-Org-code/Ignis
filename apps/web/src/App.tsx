import { useEffect } from "react";
import { useApp } from "./lib/app-context";
import { go, useRoute } from "./lib/router";
import { Shell } from "./components/Shell";
import { SignIn } from "./pages/SignIn";
import { Overview } from "./pages/Overview";
import { Words } from "./pages/Words";
import { ReportDetail, Reports } from "./pages/Reports";
import { NotFound, Practice } from "./pages/Practice";
import { Privacy, PublicPrivacy } from "./pages/Privacy";
import { Costs } from "./pages/Costs";
import { Room } from "./pages/Room";
import { Account } from "./pages/Account";
import { isComingLater } from "./lib/features";

export function App() {
  const { session } = useApp();
  const [page = "", sub] = useRoute();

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
  // Pages that are not offered yet look like any unknown address.
  switch (isComingLater(page) ? "" : page) {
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
      content = session.isAdmin ? <Costs /> : <NotFound />;
      break;
    default:
      content = <NotFound />;
  }

  return <Shell current={page}>{content}</Shell>;
}
