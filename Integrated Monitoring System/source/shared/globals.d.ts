declare const __REMOTE_REVISION__: string;
declare module "monitoring/panel" {
  const Panel: import("react").ComponentType<import("./contract").PanelProps>;
  export const revision: string;
  export default Panel;
}
declare module "analytics/panel" { export {default, revision} from "monitoring/panel"; }
declare module "alerts/panel" { export {default, revision} from "monitoring/panel"; }
