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
    private readonly MAX_NOTIFICATION_HISTORY = 1000; // Limit notification history
    private readonly NOTIFICATION_CLEANUP_INTERVAL = 5 * 60 * 1000; // 5 minutes

    constructor() {
        console.log('🚀 SSEManager initialized');
        this.startNotificationChecker();
        this.startHeartbeat();
        this.startConnectionCleanup();
        this.startNotificationCleanup();
    }

    addClient(userId: string, res: Response) {
        this.removeClient(userId);

        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': 'https://tasklyyy.netlify.app/',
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

        res.on('close', () => {
            console.log(`res.close event for user ${userId}`);
            try { console.log(new Error('res.close stack').stack); } catch (_) {}
            this.removeClient(userId);
        });
        res.on('error', (err) => {
            console.error(`res.error event for user ${userId}:`, err);
            try { console.log(new Error('res.error stack').stack); } catch (_) {}
            this.removeClient(userId);
        });
        res.on('finish', () => {
            console.log(`res.finish event for user ${userId}`);
            try { console.log(new Error('res.finish stack').stack); } catch (_) {}
            this.removeClient(userId);
        });

        console.log(`✅ SSE client connected: ${userId}`);
        console.log(`📊 Total active clients: ${this.getConnectedClientsCount()}`);
    }

    removeClient(userId: string) {
        const client = this.clients.get(userId);
        if (!client) return;

        client.isActive = false;
        try {
            // Prefer safer checks for Node/Express response state across versions
            // `finished` and `writableEnded` are good indicators that the response
            // has already been ended. `destroyed` may not exist on older Node.
            const res = client.response as any;
            const isFinished = !!res.finished || !!res.writableEnded || !!res.destroyed;
            if (!isFinished) {
                // try to end the response gracefully
                try {
                    res.end();
                } catch (e) {
                    // fallback to destroy if end fails
                    try { res.destroy(); } catch (_) { /* ignore */ }
                }
            }
        } catch (e) {
            console.error('Error closing SSE connection:', e);
        }
        this.clients.delete(userId);
        // Include a stack trace to help identify where removeClient was triggered from
        console.log(`❌ SSE client disconnected: ${userId}`);
        try {
            // lightweight stack capture
            const stack = new Error('SSE disconnect stack').stack;
            console.log(stack);
        } catch (e) {
            // ignore any stack errors
        }
        console.log(`📊 Total active clients: ${this.getConnectedClientsCount()}`);
    }

    sendToClient(userId: string, data: any, eventType?: string) {
        const client = this.clients.get(userId);
        // defensive checks for various response states
        const res = client?.response as any | undefined;
        const resDestroyed = !!(res && (res.destroyed === true || res.socket?.destroyed === true));
        const resFinished = !!(res && (res.finished === true || res.writableEnded === true));

        if (!client || !client.isActive || resDestroyed || resFinished) {
            // debug log to help trace why client considered unavailable
            console.log(`sendToClient: client unavailable for ${userId}`, {
                clientExists: !!client,
                isActive: client?.isActive,
                resDestroyed,
                resFinished,
                headersSent: res?.headersSent,
                writableEnded: res?.writableEnded,
                finished: res?.finished,
                socketDestroyed: res?.socket?.destroyed
            });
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

    async sendTodoNotification(userId: string, notification: TodoNotification) {
        const sent = this.sendToClient(userId, {
            type: 'todo_notification',
            notification,
            timestamp: new Date().toISOString()
        }, 'notification');

        console.log(`SSE notification sent: ${sent} for user: ${userId}`);
        

        // Only send push if user has no active SSE connection
        if (!sent) {
            console.log(`User ${userId} not connected via SSE, attempting push fallback`);

            // Always await the promise here so logs show up deterministically in terminal
            try {
                const pushResult = await sendPushNotification(userId, {
                    title: notification.title,
                    body: notification.message,
                    data: {
                        id: notification.id,
                        type: notification.type,
                        categories: notification.categories
                    }
                });

                console.log(`Push notification sent (fallback) for user ${userId}:`, pushResult);
            } catch (err) {
                console.error(`Push send failed for user ${userId}:`, err);
            }
            
        }

        return sent;
    }

    public getConnectedClientsCount(): number {
        return this.clients.size;
    }

    private async checkTodoNotifications() {
    try {
        const now = new Date();

        // Fetch ALL incomplete todos
        const todos = await prisma.todo.findMany({
            where: { completed: false },
            select: { id: true, title: true, time: true, date: true, categories: true, userId: true }
        });

        console.log("todos",todos);
        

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
                // First try SSE
                console.log("Attempting to send notification via SSE:", notification);
                
                const sentViaSSE = this.sendToClient(todo.userId, {
                    type: 'todo_notification',
                    notification,
                    timestamp: new Date().toISOString()
                }, 'notification');

                // If user not connected → Push fallback
                if (!sentViaSSE) {
                    console.log("User not connected via SSE, sending push notification");
                    
                   const res =  await sendPushNotification(todo.userId, {
                        title: notification.title,
                        body: notification.message,
                        data: {
                            id: notification.id,
                            type: notification.type,
                            categories: notification.categories
                        }
                    }).catch(err => console.error("Push send failed:", err));

                    console.log(`Push notification sent for user ${todo.userId}:`, res);
                    
                }

                this.sentNotifications.set(key, Date.now());
            }
        }

        // Notification cleanup is now handled by the dedicated cleanup method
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

    private startNotificationCleanup() {
        setInterval(() => {
            this.cleanupNotificationHistory();
        }, this.NOTIFICATION_CLEANUP_INTERVAL);
    }

    private cleanupNotificationHistory() {
        const now = Date.now();
        const cutoff = now - 10 * 60 * 1000; // 10 minutes ago
        
        // Remove old notifications
        for (const [key, timestamp] of this.sentNotifications.entries()) {
            if (timestamp < cutoff) {
                this.sentNotifications.delete(key);
            }
        }

        // If we still have too many notifications, remove the oldest ones
        if (this.sentNotifications.size > this.MAX_NOTIFICATION_HISTORY) {
            const entries = Array.from(this.sentNotifications.entries());
            entries.sort((a, b) => a[1] - b[1]); // Sort by timestamp
            
            const toRemove = entries.slice(0, entries.length - this.MAX_NOTIFICATION_HISTORY);
            toRemove.forEach(([key]) => this.sentNotifications.delete(key));
        }

        console.log(`Notification history cleaned up. Current size: ${this.sentNotifications.size}`);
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
