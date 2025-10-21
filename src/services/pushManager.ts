import webpush from "web-push";
import prisma from "../utils/prisma";

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT!,        // e.g. "mailto:you@example.com"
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
  try {
    const subs = await prisma.pushSubscription.findMany({ where: { userId } });
    if (!subs.length) {
      console.warn(`No push subscriptions found for user: ${userId}`);
      return [];
    }

    const stringPayload = JSON.stringify(payload);
    console.log(`Sending push notification to ${subs.length} subscription(s) for user: ${userId}`);

    const notifications = subs.map(async (sub) => {
      try {
        return await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          stringPayload
        );
      } catch (err: any) {
        console.error(`Push delivery error for subscription ${sub.endpoint}:`, {
          statusCode: err.statusCode,
          body: err.body,
          message: err.message
        });
        
        // Remove invalid subscriptions
        if (err.statusCode === 410 || err.statusCode === 404) {
          console.log(`Removing invalid subscription: ${sub.endpoint}`);
          await prisma.pushSubscription.delete({ where: { endpoint: sub.endpoint } });
        }
        
        throw err; // Re-throw to be caught by Promise.allSettled
      }
    });

    const results = await Promise.allSettled(notifications);
    
    const successCount = results.filter(r => r.status === 'fulfilled').length;
    const failureCount = results.filter(r => r.status === 'rejected').length;
    
    console.log(`Push notification results: ${successCount} successful, ${failureCount} failed`);
    
    return results;
  } catch (error) {
    console.error("Error in sendPushNotification:", error);
    throw error;
  }
};
