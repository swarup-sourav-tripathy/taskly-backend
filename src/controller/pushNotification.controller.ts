import { Request, Response } from "express";
import { verifyToken } from "@clerk/express";
import { saveSubscription, sendPushNotification } from "../services/pushManager";

export const subscribeToPush = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader("Access-Control-Allow-Origin", "https://tasklyyy.netlify.app/");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

    const token = req.query.token as string;
    if (!token) {
      res.status(401).json({ 
        success: false,
        message: "Token missing",
        code: "MISSING_TOKEN"
      });
      return;
    }

    if (!req.body || !req.body.endpoint || !req.body.keys) {
      res.status(400).json({ 
        success: false,
        message: "Invalid subscription data",
        code: "INVALID_SUBSCRIPTION"
      });
      return;
    }

    const payload = await verifyToken(token, { secretKey: process.env.CLERK_SECRET_KEY });
    const userId = payload.sub;

    const subscription = req.body;
    await saveSubscription(userId, subscription);

    console.log(`Push subscription saved for user: ${userId}`);
    res.json({ 
      success: true, 
      message: "Subscription saved successfully" 
    });
  } catch (err: any) {
    console.error("Push subscribe error:", err);
    
    if (err.name === 'JWTVerificationError') {
      res.status(401).json({ 
        success: false,
        message: "Invalid token",
        code: "INVALID_TOKEN"
      });
      return;
    }

    res.status(500).json({ 
      success: false,
      message: "Failed to subscribe",
      code: "SUBSCRIPTION_FAILED"
    });
  }
};

export const sendTestPush = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader("Access-Control-Allow-Origin", "https://tasklyyy.netlify.app/");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

    const { userId, message } = req.body;
    
    if (!userId || !message) {
      res.status(400).json({ 
        success: false,
        message: "Missing userId or message",
        code: "MISSING_PARAMETERS"
      });
      return;
    }

    console.log(`Sending test push to user: ${userId}, message: ${message}`);
    
    const payload = { 
      title: "Test Notification", 
      body: message,
      data: {
        type: 'test',
        timestamp: Date.now()
      }
    };

    console.log("Sending test push:", payload);
    const response = await sendPushNotification(userId, payload);

    console.log("Push notification response:", response);
    
    const successCount = response.filter(r => r.status === 'fulfilled').length;
    const failureCount = response.filter(r => r.status === 'rejected').length;

    res.json({ 
      success: true,
      message: "Test push sent",
      results: {
        total: response.length,
        successful: successCount,
        failed: failureCount
      }
    });
  } catch (err: any) {
    console.error("Push send error:", err);
    res.status(500).json({ 
      success: false,
      message: "Failed to send push notification",
      code: "PUSH_SEND_FAILED"
    });
  }
};
