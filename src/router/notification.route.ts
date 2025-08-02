import { Router } from "express";
import { connectToSSE } from "../controller/notification.controller";

const router = Router();

router.get("/notifications", (req, res) => {
  Promise.resolve(connectToSSE(req, res));
});

export default router;
