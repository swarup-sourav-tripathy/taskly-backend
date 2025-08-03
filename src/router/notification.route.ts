import { Router } from "express";
import { connectToSSE } from "../controller/notification.controller";

const router = Router();

router.get("/notifications", connectToSSE);

export default router;
