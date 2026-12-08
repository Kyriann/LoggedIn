import logo from "../assets/logo.svg";

/** Logo LoggedIn : un « L » tracé comme une liaison entre deux nœuds. */
export function Logo({ size = 22 }: { size?: number }) {
  return <img src={logo} width={size} height={size} alt="" className="logo-img" draggable={false} />;
}
