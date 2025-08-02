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

// Use PORT from environment or default to 8000
const PORT = process.env.PORT || 8000;

app.listen(PORT, () => {
  console.log(`App listening on: ${PORT} PORT Number`);
});