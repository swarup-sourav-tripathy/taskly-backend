// services/sseManager.ts
import { Response } from 'express';
import prisma from '../utils/prisma';
import { sendPushNotification } from './pushManager';

type TodoNotification = {
    id: string;
    title: string;
    time: Date;
    date: string;
    categories: string[];
    type: 'reminder' | 'due';
    message: string;
    autoClose?: number;
};

type SSEClient = {
    userId: string;
    response: Response;
    lastHeartbeat: Date;
    isActive: boolean;
};

class SSEManager {
    private clients: Map<string, SSEClient> = new Map();
    private notificationInterval: NodeJS.Timeout | null = null;
    private heartbeatInterval: NodeJS.Timeout | null = null;
    private connectionCleanupInterval: NodeJS.Timeout | null = null;
    private sentNotifications: Map<string, number> = new Map(); // key -> timestamp

    constructor() {
        console.log('🚀 SSEManager initialized');
        this.startNotificationChecker();
        this.startHeartbeat();
        this.startConnectionCleanup();
    }

    addClient(userId: string, res: Response) {
        this.removeClient(userId);

        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': 'https://tasklyyy.netlify.app',
            'X-Accel-Buffering': 'no',
            'Transfer-Encoding': 'chunked'
        });

        // flush headers explicitly
        res.flushHeaders?.();

        res.setTimeout(0);

        const client: SSEClient = {
            userId,
            response: res,
            lastHeartbeat: new Date(),
            isActive: true
        };

        this.clients.set(userId, client);

        this.sendToClient(userId, {
            type: 'connection',
            message: 'Connected to todo notifications',
            timestamp: new Date().toISOString()
        }, 'connect');

        res.on('close', () => this.removeClient(userId));
        res.on('error', () => this.removeClient(userId));
        res.on('finish', () => this.removeClient(userId));

        console.log(`✅ SSE client connected: ${userId}`);
        console.log(`📊 Total active clients: ${this.getConnectedClientsCount()}`);
    }

    removeClient(userId: string) {
        const client = this.clients.get(userId);
        if (!client) return;

        client.isActive = false;
        try {
            if (!client.response.destroyed) {
                client.response.end();
            }
        } catch (e) {
            console.error('Error closing SSE connection:', e);
        }
        this.clients.delete(userId);
        console.log(`❌ SSE client disconnected: ${userId}`);
        console.log(`📊 Total active clients: ${this.getConnectedClientsCount()}`);
    }

    sendToClient(userId: string, data: any, eventType?: string) {
        const client = this.clients.get(userId);
        if (!client || !client.isActive || client.response.destroyed) {
            return false;
        }

        try {
            let msg = '';
            if (eventType) msg += `event: ${eventType}\n`;
            msg += `data: ${JSON.stringify(data)}\n\n`;

            client.response.write(msg);
            client.lastHeartbeat = new Date();
            return true;
        } catch (err) {
            console.error('Error sending SSE:', err);
            this.removeClient(userId);
            return false;
        }
    }

    sendTodoNotification(userId: string, notification: TodoNotification) {
        const sent = this.sendToClient(userId, {
            type: 'todo_notification',
            notification,
            timestamp: new Date().toISOString()
        }, 'notification');

        // Only send push if user has no active SSE connection
        if (!sent) {
            sendPushNotification(userId, {
                title: notification.title,
                body: notification.message,
                data: {
                    id: notification.id,
                    type: notification.type,
                    categories: notification.categories
                }
            }).catch(err => console.error("Push send failed:", err));
        }

        return sent;
    }

    public getConnectedClientsCount(): number {
        return this.clients.size;
    }

    private async checkTodoNotifications() {
        try {
            const now = new Date();
            const fiveMinutesFromNow = new Date(now.getTime() + 5 * 60 * 1000);

            const userIds = Array.from(this.clients.keys()).filter(u => this.clients.get(u)?.isActive);
            if (userIds.length === 0) return;

            const todos = await prisma.todo.findMany({
                where: { userId: { in: userIds }, completed: false },
                select: { id: true, title: true, time: true, date: true, categories: true, userId: true }
            });

            for (const todo of todos) {
                const todoDateTime = new Date(todo.date);
                const t = new Date(todo.time);
                todoDateTime.setHours(t.getHours(), t.getMinutes(), t.getSeconds(), 0);

                const minutesDiff = Math.floor((todoDateTime.getTime() - now.getTime()) / 60000);

                let key = '';
                let notification: TodoNotification | null = null;

                if (minutesDiff === 5) {
                    key = `${todo.id}-reminder`;
                    if (!this.sentNotifications.has(key)) {
                        notification = {
                            id: todo.id,
                            title: todo.title,
                            message: `Reminder: "${todo.title}" is due in 5 minutes at ${todo.time}`,
                            type: 'reminder',
                            time: todo.time,
                            date: todo.date.toISOString(),
                            categories: todo.categories,
                            autoClose: 7000
                        };
                    }
                } else if (minutesDiff <= 1 && minutesDiff >= 0) {
                    key = `${todo.id}-due-${Math.floor(Date.now() / 60000)}`;
                    if (!this.sentNotifications.has(key)) {
                        notification = {
                            id: todo.id,
                            title: todo.title,
                            message: `"${todo.title}" is due now!`,
                            type: 'due',
                            time: todo.time,
                            date: todo.date.toISOString(),
                            categories: todo.categories
                        };
                    }
                }

                if (notification) {
                    this.sendTodoNotification(todo.userId, notification);
                    this.sentNotifications.set(key, Date.now());
                }
            }

            // cleanup old keys
            const cutoff = Date.now() - 10 * 60 * 1000;
            for (const [k, ts] of this.sentNotifications.entries()) {
                if (ts < cutoff) this.sentNotifications.delete(k);
            }
        } catch (e) {
            console.error('Error checking notifications:', e);
        }
    }

    private startNotificationChecker() {
        this.notificationInterval = setInterval(() => this.checkTodoNotifications(), 60000);
        this.checkTodoNotifications(); // run once on startup
    }

    private startHeartbeat() {
        this.heartbeatInterval = setInterval(() => {
            this.clients.forEach((_, u) => {
                this.sendToClient(u, { type: 'heartbeat', timestamp: new Date().toISOString() }, 'heartbeat');
            });
        }, 30000);
    }

    private startConnectionCleanup() {
        this.connectionCleanupInterval = setInterval(() => {
            const now = Date.now();
            this.clients.forEach((c, u) => {
                if (!c.isActive || now - c.lastHeartbeat.getTime() > 2 * 60 * 1000) {
                    this.removeClient(u);
                }
            });
        }, 120000);
    }

    cleanup() {
        clearInterval(this.notificationInterval!);
        clearInterval(this.heartbeatInterval!);
        clearInterval(this.connectionCleanupInterval!);
        this.clients.forEach((_, u) => this.removeClient(u));
    }
}

export const sseManager = new SSEManager();
export const cleanupSSEManager = () => sseManager.cleanup();
