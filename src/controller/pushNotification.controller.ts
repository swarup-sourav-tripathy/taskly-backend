import { Request, Response } from "express";
import { verifyToken } from "@clerk/express";
import { saveSubscription, sendPushNotification } from "../services/pushManager";

export const subscribeToPush = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.query.token as string;
    if (!token) {
      res.status(401).json({ message: "Token missing" });
      return;
    }

    const payload = await verifyToken(token, { secretKey: process.env.CLERK_SECRET_KEY });
    const userId = payload.sub;

    const subscription = req.body; 
    await saveSubscription(userId, subscription);

    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe error:", err);
    res.status(500).json({ error: "Failed to subscribe" });
  }
};

export const sendTestPush = async (req: Request, res: Response): Promise<void> => {
  try {
    const { userId, message } = req.body;
    await sendPushNotification(userId, { title: "Test", message });
    res.json({ success: true });
  } catch (err) {
    console.error("Push send error:", err);
    res.status(500).json({ error: "Failed to send push" });
  }
};
