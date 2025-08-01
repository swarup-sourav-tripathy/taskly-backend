import { Router } from "express";
import { connectToSSE } from "../controller/notification.controller";
import { requireAuth } from "@clerk/express";

const router = Router();

router.get("/notifications",requireAuth() ,  connectToSSE);

export default router;
