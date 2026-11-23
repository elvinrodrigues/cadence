import { api } from './api';

export type PushSupport = 'supported' | 'unsupported' | 'ios-needs-install';
export type EnableRemindersResult =
  | 'enabled'
  | 'denied'
  | 'unsupported'
  | 'error';

/**
 * Checks whether the current browser supports Web Push notifications.
 * On iOS Safari outside standalone (Home Screen PWA) mode, returns 'ios-needs-install'.
 * In next dev or unsupported browsers, returns 'unsupported'.
 */
export function pushSupport(): PushSupport {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'unsupported';
  }

  try {
    const ua = navigator.userAgent || '';
    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    const isStandalone =
      ('standalone' in navigator &&
        Boolean(
          (navigator as unknown as { standalone?: boolean }).standalone
        )) ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches);

    if (isIOS && !isStandalone) {
      return 'ios-needs-install';
    }

    if (
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !('Notification' in window)
    ) {
      return 'unsupported';
    }

    if (process.env.NODE_ENV === 'development') {
      return 'unsupported';
    }

    return 'supported';
  } catch {
    return 'unsupported';
  }
}

/**
 * Converts a base64url string (such as a VAPID public key) to a Uint8Array
 * suitable for PushManager.subscribe({ applicationServerKey }).
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Returns the active push subscription on this device, or null if none exists.
 */
export async function getDeviceSubscription(): Promise<PushSubscription | null> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return null;
  }

  try {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.pushManager) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

/**
 * Requests Notification permission, subscribes the browser to Web Push,
 * and registers the subscription on the server.
 */
export async function enableReminders(): Promise<EnableRemindersResult> {
  if (pushSupport() !== 'supported') {
    return 'unsupported';
  }

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    return 'error';
  }

  if (permission !== 'granted') {
    return 'denied';
  }

  try {
    // In next dev or if service worker registration is absent, ensure we don't hang
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);

    if (!reg || !reg.pushManager) {
      return 'unsupported';
    }

    const { public_key: publicKey } = await api.getPushKey();
    if (!publicKey) {
      return 'error';
    }

    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    const subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });

    const subJson = subscription.toJSON();
    if (
      !subJson.endpoint ||
      !subJson.keys ||
      typeof subJson.keys.p256dh !== 'string' ||
      typeof subJson.keys.auth !== 'string'
    ) {
      return 'error';
    }

    await api.subscribePush({
      endpoint: subJson.endpoint,
      keys: {
        p256dh: subJson.keys.p256dh,
        auth: subJson.keys.auth,
      },
    });

    return 'enabled';
  } catch {
    return 'error';
  }
}

/**
 * Unsubscribes the browser PushSubscription and deletes it from the server.
 */
export async function disableReminders(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  try {
    const sub = await getDeviceSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
      if (endpoint) {
        await api.unsubscribePush(endpoint).catch(() => {});
      }
    }
    return true;
  } catch {
    return false;
  }
}

// pushEndpointId matches the server's endpoint_id (sha256 hex of the endpoint URL),
// so the device list can mark "This device" without sending the endpoint anywhere.
export async function pushEndpointId(endpoint: string): Promise<string> {
  const bytes = new TextEncoder().encode(endpoint);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// currentEndpointId is this browser's endpoint_id, or null when it has no subscription.
export async function currentEndpointId(): Promise<string | null> {
  try {
    const sub = await getDeviceSubscription();
    return sub ? await pushEndpointId(sub.endpoint) : null;
  } catch {
    return null;
  }
}
