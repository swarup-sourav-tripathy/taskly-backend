import { Router } from "express";
import { subscribeToPush , sendTestPush } from "../controller/pushNotification.controller";

const router = Router();

router.post("/subscribe", subscribeToPush);
router.post("/test", sendTestPush);


export default router;