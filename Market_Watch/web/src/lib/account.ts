import { postPushUnsubscribe, postSignOut } from "./api";
import { forgetGoogleChoice } from "./googleSignIn";
import { currentSubscription } from "./push";

/**
 * Signs out on this device. Alerts on this device are turned off first, so
 * the next person to use it doesn't get your notifications.
 */
export async function signOutHere(): Promise<void> {
  try {
    const sub = await currentSubscription();
    if (sub) {
      await postPushUnsubscribe(sub.endpoint).catch(() => undefined);
      await sub.unsubscribe();
    }
  } catch {
    /* no push on this device */
  }
  await postSignOut().catch(() => undefined);
  forgetGoogleChoice();
  location.assign("/");
}
