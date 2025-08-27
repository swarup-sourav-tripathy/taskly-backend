// services/sseManager.ts - DEBUGGED VERSION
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
    private sentNotifications: Set<string> = new Set(); // Prevent duplicates

    constructor() {
        console.log('🚀 SSEManager initialized');
        this.startNotificationChecker();
        this.startHeartbeat();
        this.startConnectionCleanup();
    }

    addClient(userId: string, res: Response) {
        // Remove existing client if any
        this.removeClient(userId);

        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': 'https://tasklyyy.netlify.app',
            'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Headers': 'Cache-Control, Authorization',
            'X-Accel-Buffering': 'no',
            'Transfer-Encoding': 'chunked'
        });

        // Disable request timeout
        res.setTimeout(0);

        // Add client to map BEFORE sending any data
        const client: SSEClient = {
            userId,
            response: res,
            lastHeartbeat: new Date(),
            isActive: true
        };

        this.clients.set(userId, client);

        // Send initial connection message
        this.sendToClient(userId, {
            type: 'connection',
            message: 'Connected to todo notifications',
            timestamp: new Date().toISOString()
        }, 'connect');

        // Handle client disconnect
        res.on('close', () => {
            console.log(`Client ${userId} connection closed`);
            this.removeClient(userId);
        });

        res.on('error', (error) => {
            console.error(`Client ${userId} connection error:`, error);
            this.removeClient(userId);
        });

        res.on('finish', () => {
            console.log(`Client ${userId} connection finished`);
            this.removeClient(userId);
        });

        console.log(`✅ SSE client connected: ${userId}`);
        console.log(`📊 Total active clients: ${this.getConnectedClientsCount()}`);
    }

    removeClient(userId: string) {
        const client = this.clients.get(userId);
        if (client) {
            client.isActive = false;
            try {
                if (!client.response.destroyed && client.response.headersSent) {
                    client.response.end();
                }
            } catch (error) {
                console.error('Error closing SSE connection:', error);
            }
            this.clients.delete(userId);
            console.log(`❌ SSE client disconnected: ${userId}`);
            console.log(`📊 Total active clients: ${this.getConnectedClientsCount()}`);
        }
    }

    // Send data to a specific user with proper SSE formatting
    sendToClient(userId: string, data: any, eventType?: string) {
        const client = this.clients.get(userId);
        console.log(`🔍 Attempting to send to client ${userId}:`, {
            clientExists: !!client,
            isActive: client?.isActive,
            isDestroyed: client?.response.destroyed,
            eventType,
            dataType: data.type
        });

        if (client && client.isActive && !client.response.destroyed) {
            try {
                let sseMessage = '';

                if (eventType) {
                    sseMessage += `event: ${eventType}\n`;
                }

                sseMessage += `data: ${JSON.stringify(data)}\n\n`;

                console.log(`📤 Sending SSE message to ${userId}:`, sseMessage.replace(/\n/g, '\\n'));

                const writeResult = client.response.write(sseMessage);

                if (!writeResult) {
                    console.warn(`⚠️ Write buffer full for client ${userId}`);
                } else {
                    console.log(`✅ Message sent successfully to ${userId}`);
                }

                client.lastHeartbeat = new Date();
                return true;
            } catch (error) {
                console.error('❌ Error sending SSE data to', userId, ':', error);
                this.removeClient(userId);
                return false;
            }
        } else {
            console.log(`❌ Cannot send to client ${userId} - client not available or inactive`);
        }
        return false;
    }

    sendTodoNotification(userId: string, notification: TodoNotification) {
        console.log(`🔔 Attempting to send notification to ${userId}:`, {
            title: notification.title,
            type: notification.type,
            message: notification.message
        });

        const sent = this.sendToClient(userId, {
            type: 'todo_notification',
            notification: {
                id: notification.id,
                title: notification.title,
                message: notification.message,
                type: notification.type,
                time: notification.time,
                date: notification.date,
                categories: notification.categories,
                priority: notification.type === 'due' ? 'high' : 'normal',
                requireInteraction: notification.type === 'due',
                autoClose: notification.type === 'reminder' ? 10000 : null
            },
            timestamp: new Date().toISOString()
        }, 'notification');

        sendPushNotification(userId, {
            title: notification.title,
            body: notification.message,
            data: {
                id: notification.id,
                type: notification.type,
                categories: notification.categories
            }
        }).catch(err => console.error("Push send failed:", err));

        if (sent) {
            console.log(`✅ Successfully sent browser notification for "${notification.title}" (${notification.type}) to user ${userId}`);
        } else {
            console.log(`❌ Failed to send notification for "${notification.title}" to user ${userId}`);
        }

        return sent;
    }

    // Method to send system announcements as browser notifications
    sendSystemNotification(title: string, message: string, options: {
        priority?: 'low' | 'normal' | 'high';
        requireInteraction?: boolean;
        autoClose?: number;
        icon?: string;
    } = {}) {
        console.log(`📢 Sending system notification to all clients:`, { title, message });

        this.clients.forEach((client, userId) => {
            this.sendToClient(userId, {
                type: 'system_notification',
                notification: {
                    id: `system-${Date.now()}`,
                    title: title,
                    message: message,
                    type: 'system',
                    priority: options.priority || 'normal',
                    requireInteraction: options.requireInteraction || false,
                    autoClose: options.autoClose || 5000,
                    icon: options.icon || 'info'
                },
                timestamp: new Date().toISOString()
            }, 'system');
        });
    }

    // Send heartbeat to all clients to keep connections alive
    private sendHeartbeatToAll() {
        const now = new Date();
        const activeClients = Array.from(this.clients.entries()).filter(([_, client]) => client.isActive);

        console.log(`💓 Sending heartbeat to ${activeClients.length} active clients`);

        activeClients.forEach(([userId, client]) => {
            const sent = this.sendToClient(userId, {
                type: 'heartbeat',
                timestamp: now.toISOString()
            }, 'heartbeat');

            if (!sent) {
                console.log(`❌ Failed to send heartbeat to ${userId}`);
            }
        });
    }

    private startNotificationChecker() {
        console.log('🔄 Starting notification checker (60 second intervals)');
        this.notificationInterval = setInterval(async () => {
            console.log('⏰ Running notification check...');
            await this.checkTodoNotifications();
        }, 60000); // 1 minute interval

        // Also run once immediately for testing
        setTimeout(() => {
            console.log('🧪 Running initial notification check...');
            this.checkTodoNotifications();
        }, 5000);
    }

    private startHeartbeat() {
        console.log('💓 Starting heartbeat (30 second intervals)');
        this.heartbeatInterval = setInterval(() => {
            this.sendHeartbeatToAll();
        }, 30000);
    }

    private startConnectionCleanup() {
        console.log('🧹 Starting connection cleanup (2 minute intervals)');
        this.connectionCleanupInterval = setInterval(() => {
            const now = new Date();
            const staleThreshold = 2 * 60 * 1000; // 2 minutes

            this.clients.forEach((client, userId) => {
                const timeSinceLastHeartbeat = now.getTime() - client.lastHeartbeat.getTime();
                if (timeSinceLastHeartbeat > staleThreshold || client.response.destroyed) {
                    console.log(`🗑️ Cleaning up stale connection for user ${userId} (${timeSinceLastHeartbeat}ms since last heartbeat)`);
                    this.removeClient(userId);
                }
            });
        }, 120000);
    }

    private async checkTodoNotifications() {
        try {
            const now = new Date();
            const fiveMinutesFromNow = new Date(now.getTime() + 5 * 60 * 1000);

            console.log(`🔍 Checking notifications between ${now.toISOString()} and ${fiveMinutesFromNow.toISOString()}`);

            // Get all active clients
            const userIds = Array.from(this.clients.keys()).filter(userId =>
                this.clients.get(userId)?.isActive
            );

            console.log(`👥 Active user IDs to check: [${userIds.join(', ')}]`);

            if (userIds.length === 0) {
                console.log('⚠️ No active clients to check notifications for');
                return;
            }

            // Get todos for all connected users - FIXED QUERY
            const upcomingTodos = await prisma.todo.findMany({
                where: {
                    userId: { in: userIds },
                    completed: false,
                    // Remove the date filter for now to see if we get any todos
                    // We'll filter by time manually
                },
                select: {
                    id: true,
                    title: true,
                    time: true,
                    date: true,
                    categories: true,
                    userId: true
                }
            });

            console.log(`📋 Found ${upcomingTodos.length} incomplete todos for connected users`);

            if (upcomingTodos.length > 0) {
                console.log('📝 Todo details:', upcomingTodos.map(t => ({
                    id: t.id,
                    title: t.title,
                    userId: t.userId,
                    date: t.date.toISOString(),
                    time: t.time.toISOString()
                })));
            }

            for (const todo of upcomingTodos) {
                // Create combined datetime from date and time
                const todoDateTime = new Date(todo.date);
                const timeDate = new Date(todo.time);

                // Set the time from the time field to the date
                todoDateTime.setHours(
                    timeDate.getHours(),
                    timeDate.getMinutes(),
                    timeDate.getSeconds(),
                    0
                );

                const timeDiff = todoDateTime.getTime() - now.getTime();
                const minutesDiff = Math.floor(timeDiff / (1000 * 60));

                console.log(`⏱️ Todo "${todo.title}" scheduled for ${todoDateTime.toISOString()}, ${minutesDiff} minutes from now`);

                let notification: TodoNotification | null = null;

                // Check if it's time for 5-minute reminder
                if (minutesDiff === 5) {
                    const notificationKey = `${todo.id}-reminder-5`;
                    if (!this.sentNotifications.has(notificationKey)) {
                        notification = {
                            id: todo.id,
                            title: todo.title,
                            message: `Reminder: "${todo.title}" is due in 5 minutes at ${todo.time}`,
                            type: "reminder",
                            time: todo.time,
                            date: todo.date.toISOString(),
                            categories: todo.categories,
                            autoClose: 7000,
                        };

                        console.log("🔔 [Backend] Sending reminder payload:", notification);
                        const sent = this.sendTodoNotification(todo.userId, notification);
                        console.log("✅ [Backend] Reminder sent to client:", sent);

                        this.sentNotifications.add(notificationKey);
                    }
                }

                // Check if it's time for due notification
                else if (minutesDiff <= 1 && minutesDiff >= 0) {
                    const notificationKey = `${todo.id}-due-${Math.floor(Date.now() / 60000)}`;

                    if (!this.sentNotifications.has(notificationKey)) {
                        notification = {
                            id: todo.id,
                            title: todo.title,
                            time: todo.time,
                            date: todo.date.toISOString(),
                            categories: todo.categories,
                            type: 'due',
                            message: `"${todo.title}" is due now!`
                        };

                        this.sentNotifications.add(notificationKey);
                        console.log(`🚨 Creating due notification for "${todo.title}"`);
                    } else {
                        console.log(`⚠️ Skipping duplicate due notification for "${todo.title}"`);
                    }
                }
                // For testing - create notifications for todos in the next 30 minutes
                else if (minutesDiff <= 30 && minutesDiff > 0) {
                    console.log(`📅 Todo "${todo.title}" is ${minutesDiff} minutes away (not triggering notification yet)`);
                }

                // Send notification only to the todo owner
                if (notification) {
                    console.log(`📨 Sending ${notification.type} notification for "${notification.title}" to user ${todo.userId}`);
                    const sent = this.sendTodoNotification(todo.userId, notification);

                    if (!sent) {
                        console.log(`❌ Failed to send notification to user ${todo.userId}`);
                    }
                } else if (minutesDiff > 5) {
                    console.log(`⏳ Todo "${todo.title}" is ${minutesDiff} minutes away (outside notification window)`);
                }
            }

            // Clean up old notification keys
            setTimeout(() => {
                const keysToDelete = Array.from(this.sentNotifications).filter(key => {
                    const timestamp = parseInt(key.split('-').pop() || '0');
                    return (Date.now() / 60000) - timestamp > 10; // Remove keys older than 10 minutes
                });
                keysToDelete.forEach(key => this.sentNotifications.delete(key));
            }, 1000);

        } catch (error) {
            console.error('❌ Error checking todo notifications:', error);
        }
    }

    getConnectedClientsCount(): number {
        return Array.from(this.clients.values()).filter(client => client.isActive).length;
    }

    getClientStatus(userId: string): { connected: boolean; lastHeartbeat?: Date } {
        const client = this.clients.get(userId);
        return {
            connected: client?.isActive ?? false,
            lastHeartbeat: client?.lastHeartbeat
        };
    }

    // Method to manually test notifications
    sendTestNotification(userId: string) {
        console.log(`🧪 Sending test notification to user ${userId}`);

        return this.sendTodoNotification(userId, {
            id: `test-${Date.now()}`,
            title: "Test Todo",
            time: new Date(),
            date: new Date().toISOString(),
            categories: ["test"],
            type: "reminder",
            message: "🧪 This is a test browser notification!"
        });
    }

    cleanup() {
        console.log('🧹 Cleaning up SSEManager...');

        if (this.notificationInterval) {
            clearInterval(this.notificationInterval);
        }
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
        }
        if (this.connectionCleanupInterval) {
            clearInterval(this.connectionCleanupInterval);
        }
        this.clients.forEach((client, userId) => {
            this.removeClient(userId);
        });
    }
}

// Create and export a singleton instance
export const sseManager = new SSEManager();

// Export for cleanup on server shutdown
export const cleanupSSEManager = () => {
    sseManager.cleanup();
};
