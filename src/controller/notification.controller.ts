import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { verifyToken } from "@clerk/express";
import { sseManager } from "../services/sseManager";

export const connectToSSE = async (req: Request, res: Response) => {
    try {
        let userId: string | null = null;

        const authResult = getAuth(req);
        userId = authResult.userId;

        if (!userId && req.query.token) {
            try {
                const payload = await verifyToken(req.query.token as string, {
                    secretKey: process.env.CLERK_SECRET_KEY
                });
                userId = payload.sub;
            } catch (error) {
                console.error("Token verification failed:", error);
                if (!res.headersSent) {
                    res.status(401).json({ error: "Invalid token" });
                }
                return;
            }
        }

        if (!userId) {
            if (!res.headersSent) {
                res.status(401).json({ error: "Unauthorized - No valid authentication found" });
            }
            return;
        }

        // Important: Don't send any response before this point
        // The SSE manager will handle all response writing
        sseManager.addClient(userId, res);

    } catch (error) {
        console.error("SSE connection error:", error);
        if (!res.headersSent) {
            res.status(500).json({ error: "Internal server error" });
        }
    }
};

// notification.controller.ts
export const sendTestNotification = async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req);
        
        if (!userId) {
            res.status(401).json({ error: "Unauthorized" });
            return;
        }

        console.log(`📧 Manual test notification requested by user ${userId}`);
        
        const sent = sseManager.sendTestNotification(userId);
        
        res.json({ 
            success: sent, 
            message: sent ? "Test notification sent successfully" : "Failed to send test notification",
            userId: userId,
            connectedClients: sseManager.getConnectedClientsCount(),
            clientStatus: sseManager.getClientStatus(userId)
        });
        
    } catch (error) {
        console.error("Error sending test notification:", error);
        res.status(500).json({ error: "Failed to send test notification" });
    }
};
