import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { verifyToken } from "@clerk/express";
import { sseManager } from "../services/sseManager";

export const connectToSSE = async (req: Request, res: Response) => {
    try {
        let userId: string | null = null;

        // 1. Try to get userId using Clerk middleware (for dev/local support)
        const authResult = getAuth(req);
        userId = authResult.userId;

        // 2. Fallback to token in query param (for deployed SSE support)
        if (!userId && req.query.token) {
            try {
                const { payload } = await verifyToken(req.query.token as string, {
                    secretKey: process.env.CLERK_SECRET_KEY
                });
                userId = (payload as { sub: string }).sub;
            } catch (err) {
                console.error("❌ Invalid Clerk token for SSE:", err);
                if (!res.headersSent) {
                    return res.status(401).json({ error: "Unauthorized: Invalid token" });
                }
                return;
            }
        }

        if (!userId) {
            if (!res.headersSent) {
                return res.status(401).json({ error: "Unauthorized: No userId found" });
            }
            return;
        }

        sseManager.addClient(userId, res);

    } catch (err) {
        console.error("❌ SSE connection error:", err);
        if (!res.headersSent) {
            res.status(500).json({ error: "Internal server error during SSE connection" });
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
