import express, { Express } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { webHookEndPoint } from "./controller/user.controller";
import todoRouter from "./router/todo.route"
import subtodoRouter from "./router/subtodo.route"
import notificationRouter from "./router/notification.route"
import pushNotificationRouter from "./router/pushNotification.route"

const app: Express = express();

// app.post("/api/v1/taskly/user/webhook", 
//     express.raw({ type: "application/json" }), 
//     webHookEndPoint
// );

app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(cookieParser());
app.use(express.static("public"));


app.use("/api/v1/taskly/todo", todoRouter);
app.use("/api/v1/taskly/subtodo", subtodoRouter);
app.use("/api/v1/taskly/sse", notificationRouter);
app.use("/api/v1/taskly/push", pushNotificationRouter);


export default app;


