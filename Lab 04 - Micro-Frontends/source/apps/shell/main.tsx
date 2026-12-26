import {createRoot} from "react-dom/client";
import {dashboard} from "../../shared/Dashboard";
const Dashboard = dashboard({
  monitoring: () => import("monitoring/panel"),
  analytics: () => import("analytics/panel"),
  alerts: () => import("alerts/panel"),
});
createRoot(document.getElementById("root")!).render(<Dashboard/>);
