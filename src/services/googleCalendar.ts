import { clerkClient } from "@clerk/express";
import { google } from "googleapis";

interface CalendarOperationResult {
    success: boolean;
    eventId?: string;
    message: string;
    error?: string;
}


async function getOAuthClient(clerkUserId: string) {
    try {
        const token = await clerkClient.users.getUserOauthAccessToken(clerkUserId, 'oauth_google');
        console.log(token, "token");

        if (token.data.length === 0 || token.data[0].token === null) {
            throw new Error('No valid OAuth token found');
        }

        const client = new google.auth.OAuth2(
            process.env.GOOGLE_CLIENT_ID,
            process.env.GOOGLE_CLIENT_SECRET,
            process.env.GOOGLE_REDIRECT_URI
        );
        const credentials: any = {
            access_token: token.data[0].token
        };

        if (token.data[0].token) {
            credentials.refresh_token = token.data[0].token;
        }

        client.setCredentials(credentials);

        await testTokenValidity(client);

        return client;
    } catch (error) {
        console.error('Error getting OAuth client:', error);
        throw new Error('Failed to authenticate with Google Calendar');
    }
}

async function testTokenValidity(client: any): Promise<void> {
    try {
        const calendar = google.calendar("v3");
        const response = await calendar.calendarList.list({
            auth: client,
            maxResults: 1
        });

        console.log(response.data, "calendar list response");

    } catch (error: any) {
        if (error.code === 401) {
            throw new Error('OAuth token expired or invalid');
        }
        throw error;
    }
}

async function findEventByTodoId(clerkUserId: string, todoId: string): Promise<string | null> {
    const oAuthClient = await getOAuthClient(clerkUserId);
    const calendar = google.calendar("v3");

    try {
        let response = await calendar.events.list({
            calendarId: 'primary',
            auth: oAuthClient,
            privateExtendedProperty: [`todoId=${todoId}`],
            maxResults: 10,
            singleEvents: true,
            timeMin: (new Date(Date.now() - 365 * 24 * 60 * 60 * 1000)).toISOString(),
        });

        if (response.data.items && response.data.items.length > 0) {

            const exactMatch = response.data.items.find(item =>
                item.extendedProperties?.private?.todoId === todoId
            );
            if (exactMatch?.id) {
                return exactMatch.id;
            }
        }

        response = await calendar.events.list({
            calendarId: 'primary',
            auth: oAuthClient,
            q: `todoId:${todoId}`,
            maxResults: 10,
            singleEvents: true,
            timeMin: (new Date(Date.now() - 365 * 24 * 60 * 60 * 1000)).toISOString(),
        });

        if (response.data.items && response.data.items.length > 0) {
            const match = response.data.items.find(item =>
                item.description?.includes(`todoId:${todoId}`) ||
                item.extendedProperties?.private?.todoId === todoId
            );
            if (match?.id) {
                return match.id;
            }
        }

        return null;
    } catch (error: any) {
        console.error('Error finding event by todo ID:', error);

        if (error.code === 403 && error.message?.includes('quota')) {
            console.log('Quota exceeded, waiting 1 second and retrying...');
            await new Promise(resolve => setTimeout(resolve, 1000));

            try {
                const retryResponse = await calendar.events.list({
                    calendarId: 'primary',
                    auth: oAuthClient,
                    privateExtendedProperty: [`todoId=${todoId}`],
                    maxResults: 5,
                    singleEvents: true,
                });

                if (retryResponse.data.items && retryResponse.data.items.length > 0) {
                    return retryResponse.data.items[0].id || null;
                }
            } catch (retryError) {
                console.error('Retry failed:', retryError);
            }
        }

        return null;
    }
}

export async function addTodoToCalendar(clerkUserId: string, todo: {
    id: string;
    title: string;
    date: Date;
    time: Date;
    categories: string[];
}): Promise<CalendarOperationResult> {
    try {
        const oAuthClient = await getOAuthClient(clerkUserId);
        const calendar = google.calendar("v3");

        const existingEventId = await findEventByTodoId(clerkUserId, todo.id);
        if (existingEventId) {
            console.log(`Event already exists for todo ${todo.id}, updating instead`);
            return await updateTodoInCalendar(clerkUserId, { ...todo, completed: false });
        }

        const eventDateTime = new Date(todo.date);
        const timeOnly = new Date(todo.time);
        eventDateTime.setHours(timeOnly.getHours(), timeOnly.getMinutes(), 0, 0);

        const endDateTime = new Date(eventDateTime);
        endDateTime.setHours(endDateTime.getHours() + 1);

        const eventResource = {
            summary: todo.title,
            description: `Todo: ${todo.title}\nCategories: ${todo.categories.join(', ')}\ntodoId:${todo.id}`,
            start: {
                dateTime: eventDateTime.toISOString(),
                timeZone: 'Asia/Kolkata',
            },
            end: {
                dateTime: endDateTime.toISOString(),
                timeZone: 'Asia/Kolkata',
            },
            reminders: {
                useDefault: false,
                overrides: [
                    {
                        method: 'popup',
                        minutes: 5,
                    },
                    {
                        method: 'email',
                        minutes: 5,
                    }
                ],
            },
            extendedProperties: {
                private: {
                    todoId: todo.id,
                    source: 'todo-app',
                },
            },
        };

        const response = await calendar.events.insert({
            calendarId: 'primary',
            auth: oAuthClient,
            requestBody: eventResource,
        });

        if (!response.data.id) {
            throw new Error('Event created but no ID returned');
        }

        return {
            success: true,
            eventId: response.data.id,
            message: 'Todo added to calendar successfully',
        };
    } catch (error: any) {
        console.error('Error adding todo to calendar:', error);

        if (error.code === 401) {
            throw new Error('Authentication failed. Please reconnect your Google Calendar.');
        } else if (error.code === 403) {
            throw new Error('Permission denied. Please check calendar permissions.');
        } else if (error.code === 429) {
            throw new Error('Rate limit exceeded. Please try again in a moment.');
        }

        throw new Error(`Failed to add todo to calendar: ${error.message}`);
    }
}

export async function updateTodoInCalendar(clerkUserId: string, todo: {
    id: string;
    title: string;
    date: Date;
    time: Date;
    categories: string[];
    completed: boolean;
}): Promise<CalendarOperationResult> {
    try {
        const oAuthClient = await getOAuthClient(clerkUserId);
        const calendar = google.calendar("v3");

        const eventId = await findEventByTodoId(clerkUserId, todo.id);

        if (!eventId) {
            if (!todo.completed) {
                console.log(`No existing event found for todo ${todo.id}, creating new one`);
                return await addTodoToCalendar(clerkUserId, todo);
            }
            return { success: true, message: 'No calendar event to update' };
        }

        if (todo.completed) {
            console.log(`Todo ${todo.id} completed, deleting from calendar`);
            return await deleteTodoFromCalendar(clerkUserId, todo.id);
        }

        try {
            await calendar.events.get({
                calendarId: 'primary',
                eventId: eventId,
                auth: oAuthClient,
            });
        } catch (error: any) {
            if (error.code === 404) {
                console.log(`Event ${eventId} not found, creating new one`);
                return await addTodoToCalendar(clerkUserId, todo);
            }
            throw error;
        }

        const eventDateTime = new Date(todo.date);
        const timeOnly = new Date(todo.time);
        eventDateTime.setHours(timeOnly.getHours(), timeOnly.getMinutes(), 0, 0);

        const endDateTime = new Date(eventDateTime);
        endDateTime.setHours(endDateTime.getHours() + 1);

        const eventResource = {
            summary: todo.title,
            description: `Todo: ${todo.title}\nCategories: ${todo.categories.join(', ')}\ntodoId:${todo.id}`,
            start: {
                dateTime: eventDateTime.toISOString(),
                timeZone: 'Asia/Kolkata',
            },
            end: {
                dateTime: endDateTime.toISOString(),
                timeZone: 'Asia/Kolkata',
            },
            reminders: {
                useDefault: false,
                overrides: [
                    {
                        method: 'popup',
                        minutes: 5,
                    },
                    {
                        method: 'email',
                        minutes: 5,
                    }
                ],
            },
            extendedProperties: {
                private: {
                    todoId: todo.id,
                    source: 'todo-app',
                },
            },
        };

        const response = await calendar.events.update({
            calendarId: 'primary',
            eventId: eventId,
            auth: oAuthClient,
            requestBody: eventResource,
        });

        return {
            success: true,
            eventId: response.data?.id || "",
            message: 'Todo updated in calendar successfully',
        };
    } catch (error: any) {
        console.error('Error updating todo in calendar:', error);

        if (error.code === 404) {

            if (!todo.completed) {
                console.log('Event not found during update, creating new one');
                return await addTodoToCalendar(clerkUserId, todo);
            }
            return { success: true, message: 'Event not found, nothing to update' };
        } else if (error.code === 401) {
            throw new Error('Authentication failed. Please reconnect your Google Calendar.');
        } else if (error.code === 403) {
            throw new Error('Permission denied. Please check calendar permissions.');
        }

        throw new Error(`Failed to update todo in calendar: ${error.message}`);
    }
}

export async function deleteTodoFromCalendar(clerkUserId: string, todoId: string): Promise<CalendarOperationResult> {
    try {
        const oAuthClient = await getOAuthClient(clerkUserId);
        const calendar = google.calendar("v3");

        const eventId = await findEventByTodoId(clerkUserId, todoId);

        if (!eventId) {
            return { success: true, message: 'No calendar event found to delete' };
        }

        try {
            await calendar.events.get({
                calendarId: 'primary',
                eventId: eventId,
                auth: oAuthClient,
            });
        } catch (error: any) {
            if (error.code === 404) {
                return { success: true, message: 'Event already deleted or not found' };
            }
            throw error;
        }

        await calendar.events.delete({
            calendarId: 'primary',
            eventId: eventId,
            auth: oAuthClient,
        });

        try {
            await calendar.events.get({
                calendarId: 'primary',
                eventId: eventId,
                auth: oAuthClient,
            });
            
            throw new Error('Event still exists after deletion attempt');
        } catch (error: any) {
            if (error.code === 404) {
               
                return {
                    success: true,
                    message: 'Todo removed from calendar successfully',
                };
            }
            throw error;
        }
    } catch (error: any) {
        console.error('Error deleting todo from calendar:', error);

        if (error.code === 404) {
            return { success: true, message: 'Event already deleted or not found' };
        } else if (error.code === 401) {
            throw new Error('Authentication failed. Please reconnect your Google Calendar.');
        } else if (error.code === 403) {
            throw new Error('Permission denied. Please check calendar permissions.');
        }

        throw new Error(`Failed to delete todo from calendar: ${error.message}`);
    }
}

// Utility function to batch operations and avoid rate limits
export async function batchCalendarOperations(operations: Array<() => Promise<any>>, delayMs: number = 100): Promise<Array<CalendarOperationResult | { success: false; error: string }>> {
    const results: Array<CalendarOperationResult | { success: false; error: string }> = [];

    for (const operation of operations) {
        try {
            const result = await operation();
            results.push(result);

            
            if (delayMs > 0) {
                await new Promise(resolve => setTimeout(resolve, delayMs));
            }
        } catch (error: any) {
            console.error('Batch operation failed:', error);
            results.push({ success: false, error: error.message });
        }
    }

    return results;
}