import { Request, Response } from "express";
import { verifyToken } from "@clerk/express";
import { saveSubscription, sendPushNotification } from "../services/pushManager";

export const subscribeToPush = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader("Access-Control-Allow-Origin", "https://tasklyyy.netlify.app");

    const token = req.query.token as string;
    if (!token) {
      res.status(401).json({ message: "Token missing" });
      return;
    }

    const payload = await verifyToken(token, { secretKey: process.env.CLERK_SECRET_KEY });
    const userId = payload.sub;

    const subscription = req.body;
    await saveSubscription(userId, subscription);

    console.log("Push subscription saved for user:", userId);

    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe error:", err);
    res.status(500).json({ error: "Failed to subscribe" });
  }
};

export const sendTestPush = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader("Access-Control-Allow-Origin", "https://tasklyyy.netlify.app");

    const { userId, message } = req.body;
    const payload = { title: "Test", message };

    console.log("Sending test push:", payload);

    await sendPushNotification(userId, payload);

    res.json({ success: true });
  } catch (err) {
    console.error("Push send error:", err);
    res.status(500).json({ error: "Failed to send push" });
  }
};
