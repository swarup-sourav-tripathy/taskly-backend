import { Router } from "express";
import { subscribeToPush , sendTestPush } from "../controller/pushNotification.controller";

const router = Router();

// Handle preflight requests
router.options("/subscribe", (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "https://tasklyyy.netlify.app");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.status(200).end();
});

router.options("/test", (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "https://tasklyyy.netlify.app");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.status(200).end();
});

router.post("/subscribe", subscribeToPush);
router.post("/test", sendTestPush);

export default router;