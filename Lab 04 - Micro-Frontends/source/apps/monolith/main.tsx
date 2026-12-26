import {createRoot} from "react-dom/client";
import {dashboard} from "../../shared/Dashboard";
import monitoring from "../monitoring/View";
import analytics from "../analytics/View";
import alerts from "../alerts/View";
const Dashboard = dashboard({
  monitoring: async () => ({default:monitoring}),
  analytics: async () => ({default:analytics}),
  alerts: async () => ({default:alerts}),
});
createRoot(document.getElementById("root")!).render(<Dashboard/>);
