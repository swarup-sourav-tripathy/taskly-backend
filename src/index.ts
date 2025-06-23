import dotenv from "dotenv";
import app from "./app";
import { clerkMiddleware } from '@clerk/express'
import { ClerkExpressWithAuth } from "@clerk/clerk-sdk-node";


dotenv.config({
  path: ".env",
});

console.log(process.env.CORS_ORIGIN,"co");

app.use(clerkMiddleware())
app.use(ClerkExpressWithAuth())

app.on("error", (error) => {
  console.log("Express doesn't connect to our database: ", error);
  throw error;
});

app.listen(process.env.PORT, () => {
  console.log(`App listening on: ${process.env.PORT} PORT Number`);
});
