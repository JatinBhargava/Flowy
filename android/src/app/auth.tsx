import { Redirect } from "expo-router";

/** flowy://auth, where Google's page returns to: lib/auth.ts has the code already, so just go to the boards. */
export default function Auth() {
  return <Redirect href="/" />;
}
