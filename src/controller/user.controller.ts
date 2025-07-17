import prisma from "../utils/prisma";
import ApiError from "../utils/apiError";
import ApiResponse from "../utils/apiResponse";
import { Request, Response } from "express";
import asyncHandler from "../utils/asyncHandler";
import { getAuth, clerkClient } from "@clerk/express";
import { Webhook } from "svix";
import { WebhookEvent } from "@clerk/express";


const webHookEndPoint = asyncHandler(async (req: Request, res: Response) => {

    const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET

    if (!WEBHOOK_SECRET) {
        throw new ApiError(500, "Webhook secret not found")
    }
    console.log(req.headers, "headers");

    const svixHeaders = {
        "svix-id": req.headers["svix-id"]?.toString() || "",
        "svix-timestamp": req.headers["svix-timestamp"]?.toString() || "",
        "svix-signature": req.headers["svix-signature"]?.toString() || "",
    };


    const svixId = req.header('svix-id') as string;
    const svixTimestamp = req.header('svix-timestamp') as string;
    const svixSignature = req.header('svix-signature') as string;

    console.log(svixId, svixTimestamp, svixSignature, "svix headers", typeof svixId, typeof svixTimestamp, typeof svixSignature);

    if (!svixId || !svixTimestamp || !svixSignature) {
        throw new ApiError(400, "Invalid webhook request")

    }

    const payload = req.body as Buffer;
    const webhook = new Webhook(WEBHOOK_SECRET)

    console.log(Buffer.isBuffer(payload), "payload");


    let evt: WebhookEvent;

    try {
        evt = webhook.verify(payload, svixHeaders) as WebhookEvent

        console.log(evt, "evt");


    } catch (error) {
        console.error("Error verifying webhook:", error);
        throw new ApiError(400, "Invalid webhook signature")
    }

    const { id } = evt.data
    const eventType = evt.type

    if (eventType === "user.created") {
        try {
            const { email_addresses, primary_email_address_id } = evt.data
            const primaryEmail = email_addresses.find((email) => email.id === primary_email_address_id)

            if (!primaryEmail) {
                throw new ApiError(400, "Primary email not found")
            }

            const newUser = await prisma.user.create({
                data: {
                    id: evt.data.id,
                    email: primaryEmail.email_address,
                }
            })


        } catch (error) {
            return res.status(500).json({
                error: "Failed to create user in database",
            })
        }

    }

    if (eventType === "user.deleted") {
        try {
            const { id } = evt.data;
            if (!id) {
                throw new ApiError(400, "User id not found")
            }

            const response = await prisma.user.delete({
                where: {
                    id: evt.data.id
                }
            })

            if (!response) {
                throw new ApiError(404, "User not found")
            }
        } catch (error) {
            console.error("Error deleting user:", error);
            return res.status(500).json({
                error: "Failed to delete user in database",
            })
        }
    }

    return res.status(200).json({
        message: "Webhook received successfully",
    })


})

export {
    webHookEndPoint
};