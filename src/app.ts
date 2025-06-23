import express, { Express } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";

const app: Express = express();
app.use(
  cors({
    origin: process.env.CORS_ORIGIN,
    credentials: false,
  })
);

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(express.static("public"));
app.use(cookieParser()) 

import { webHookEndPoint } from "./controller/user.controller";
import todoRouter from "./router/todo.route"
import subtodoRouter from "./router/subtodo.route"



app.post("/api/v1/taskly/user/webhook", express.raw({ type: 'application/json' }), webHookEndPoint);

app.use("/api/v1/taskly/todo" , todoRouter);
app.use("/api/v1/taskly/subtodo" , subtodoRouter);



export default app;


