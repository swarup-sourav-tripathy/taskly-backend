import webpush from "web-push";
import prisma from "../utils/prisma";

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT!,
  process.env.VAPID_PUBLIC_KEY!,
  process.env.VAPID_PRIVATE_KEY!
);

export const saveSubscription = async (userId: string, subscription: any) => {
  const { endpoint, keys } = subscription;

  return prisma.pushSubscription.upsert({
    where: { endpoint },
    update: {
      userId,
      p256dh: keys.p256dh,
      auth: keys.auth,
    },
    create: {
      userId,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
    },
  });
};

export const sendPushNotification = async (userId: string, payload: any) => {
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  const notifications = subs.map((sub) =>
    webpush.sendNotification(
      {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      },
      JSON.stringify(payload)
    ).catch((err: any) => {
      if (err.statusCode === 410 || err.statusCode === 404) {
        // Subscription no longer valid, remove from DB
        return prisma.pushSubscription.delete({ where: { endpoint: sub.endpoint } });
      }
    })
  );
  return Promise.allSettled(notifications);
};
