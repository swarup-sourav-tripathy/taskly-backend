import { Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { verifyToken } from "@clerk/express";
import { sseManager } from "../services/sseManager";

export const connectToSSE = async (req: Request, res: Response) => {
    try {

        const token = req.query.token as string;
        console.log(token, "token from query");
        
        if (!token) {
            res.status(401).json({ message: "Token missing" });
            return;
        }

        const fakeReq: any = {
            headers: {
                authorization: `Bearer ${token}`,
            },
        };


        let { userId } = getAuth(fakeReq);
        console.log(userId, "userId from notification");


        if (!userId && req.query.token) {
            try {
                // Verify token from query parameter using Clerk's verifyToken
                const payload = await verifyToken(req.query.token as string, {
                    secretKey: process.env.CLERK_SECRET_KEY
                });
                userId = payload.sub;
            } catch (error) {
                console.error("Token verification failed:", error);
                res.status(401).json({ error: "Invalid token" });
                return;
            }
        }

        if (!userId) {
            res.status(401).json({ error: "Unauthorized - No valid authentication found" });
            return;
        }

        // Add client to SSE manager
        sseManager.addClient(userId, res);

    } catch (error) {
        console.error("SSE connection error:", error);
        if (!res.headersSent) {
            res.status(500).json({ error: "Internal server error" });
        }
    }
};