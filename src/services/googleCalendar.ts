import { clerkClient } from "@clerk/express";
import { google } from "googleapis";

interface CalendarOperationResult {
    success: boolean;
    eventId?: string;
    message: string;
    error?: string;
}

interface ClerkOAuthToken {
    token: string;
    refresh_token?: string;
    expires_at?: number;
    scope?: string;
}

async function getOAuthClient(clerkUserId: string, forceReauth: boolean = false) {
    try {
        const tokenResponse = await clerkClient.users.getUserOauthAccessToken(clerkUserId, 'oauth_google');
        console.log('Token response:', tokenResponse);

        if (tokenResponse.data.length === 0 || !tokenResponse.data[0].token) {
            throw new Error('NO_OAUTH_TOKEN');
        }

        const tokenData = tokenResponse.data[0] as ClerkOAuthToken;

        // Check if we need to force re-authentication
        if (forceReauth) {
            throw new Error('FORCE_REAUTH');
        }

        // Validate token expiry if available
        if (tokenData.expires_at && tokenData.expires_at < Date.now() / 1000) {
            console.log('Token expired, need fresh token');
            throw new Error('TOKEN_EXPIRED');
        }

        const client = new google.auth.OAuth2(
            process.env.GOOGLE_CLIENT_ID,
            process.env.GOOGLE_CLIENT_SECRET,
            process.env.GOOGLE_REDIRECT_URI
        );

        // Set credentials with both access and refresh token if available
        const credentials: any = {
            access_token: tokenData.token,
            ...(tokenData.refresh_token && { refresh_token: tokenData.refresh_token }),
            ...(tokenData.expires_at && { expiry_date: tokenData.expires_at * 1000 })
        };

        client.setCredentials(credentials);

        // Listen for token refresh events
        client.on('tokens', (tokens) => {
            if (tokens.refresh_token) {
                console.log('New refresh token received:', tokens.refresh_token);
            }
            if (tokens.access_token) {
                console.log('New access token received');
            }
        });

        // Test token validity
        await testTokenValidity(client);
        return client;

    } catch (error: any) {
        console.error('Error getting OAuth client:', error);
        
        // Handle specific error cases
        if (error.message === 'NO_OAUTH_TOKEN') {
            throw new Error('No Google Calendar connection found. Please connect your Google Calendar account.');
        }
        
        if (error.message === 'FORCE_REAUTH' || error.message === 'TOKEN_EXPIRED') {
            throw new Error('Please reconnect your Google Calendar account with updated permissions.');
        }
        
        if (error.message?.includes('insufficient authentication scopes')) {
            throw new Error('Calendar permissions missing. Please reconnect your Google Calendar account to grant calendar access.');
        }
        
        if (error.message?.includes('invalid_grant')) {
            throw new Error('Google authorization expired. Please reconnect your Google Calendar account.');
        }

        throw new Error('Failed to authenticate with Google Calendar. Please try reconnecting your account.');
    }
}

async function testTokenValidity(client: any): Promise<void> {
    try {
        const calendar = google.calendar("v3");
        const response = await calendar.calendarList.list({
            auth: client,
            maxResults: 1
        });

        console.log("✅ Token is valid, calendar accessible");
        
        // Log available calendars for debugging
        if (response.data.items && response.data.items.length > 0) {
            console.log(`Found ${response.data.items.length} calendar(s)`);
        }

    } catch (error: any) {
        console.error('❌ Token validation failed:', error.message);
        
        // Log detailed error information
        if (error.response?.data?.error) {
            console.error('Google API Error Details:', JSON.stringify(error.response.data.error, null, 2));
        }

        // Handle specific error codes
        if (error.code === 401) {
            throw new Error('OAuth token expired or invalid');
        } else if (error.code === 403) {
            if (error.message?.includes('insufficient authentication scopes')) {
                throw new Error('Missing required Calendar scope. Please ensure https://www.googleapis.com/auth/calendar is configured in Clerk OAuth settings.');
            }
            if (error.message?.includes('Daily Limit')) {
                throw new Error('Google Calendar API daily limit exceeded. Please try again tomorrow.');
            }
            throw new Error('Access denied to Google Calendar API');
        } else if (error.code === 429) {
            throw new Error('Rate limit exceeded. Please try again in a moment.');
        } else {
            throw new Error(`Calendar API error: ${error.message}`);
        }
    }
}

async function executeWithTokenRetry<T>(
    clerkUserId: string,
    operation: (client: any) => Promise<T>,
    maxRetries: number = 1
): Promise<T> {
    let lastError: any;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const client = await getOAuthClient(clerkUserId, attempt > 0);
            return await operation(client);
        } catch (error: any) {
            lastError = error;
            console.error(`Attempt ${attempt + 1} failed:`, error.message);

            // Don't retry on these errors
            if (error.code === 403 && !error.message?.includes('invalid_grant')) {
                throw error;
            }
            
            if (error.code === 404) {
                throw error;
            }

            // Only retry on auth errors
            if (attempt < maxRetries && (error.code === 401 || error.message?.includes('invalid_grant'))) {
                console.log(`Retrying with fresh token (attempt ${attempt + 2}/${maxRetries + 1})...`);
                await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second before retry
                continue;
            }

            throw error;
        }
    }

    throw lastError;
}

async function findEventByTodoId(clerkUserId: string, todoId: string): Promise<string | null> {
    return executeWithTokenRetry(clerkUserId, async (oAuthClient) => {
        const calendar = google.calendar("v3");

        try {
            console.log(`🔍 Searching for event with todoId: ${todoId}`);

            // Search by private extended property (most reliable)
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
                    console.log(`✅ Found event by extended property: ${exactMatch.id}`);
                    return exactMatch.id;
                }
            }

            // Fallback: Search by description content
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
                    console.log(`✅ Found event by description search: ${match.id}`);
                    return match.id;
                }
            }

            console.log(`❌ No event found for todoId: ${todoId}`);
            return null;

        } catch (error: any) {
            console.error('Error finding event by todo ID:', error);

            // Handle quota exceeded with exponential backoff
            if (error.code === 403 && error.message?.includes('quota')) {
                console.log('⏳ Quota exceeded, waiting and retrying...');
                await new Promise(resolve => setTimeout(resolve, 2000));

                try {
                    const retryResponse = await calendar.events.list({
                        calendarId: 'primary',
                        auth: oAuthClient,
                        privateExtendedProperty: [`todoId=${todoId}`],
                        maxResults: 5,
                        singleEvents: true,
                    });

                    if (retryResponse.data.items && retryResponse.data.items.length > 0) {
                        const event = retryResponse.data.items[0];
                        console.log(`✅ Found event after retry: ${event.id}`);
                        return event.id || null;
                    }
                } catch (retryError) {
                    console.error('Retry failed:', retryError);
                }
            }

            // Don't throw here, return null to let caller handle
            return null;
        }
    });
}

export async function addTodoToCalendar(clerkUserId: string, todo: {
    id: string;
    title: string;
    date: Date;
    time: Date;
    categories: string[];
}): Promise<CalendarOperationResult> {
    try {
        console.log(`📅 Adding todo to calendar: ${todo.title}`);

        return await executeWithTokenRetry(clerkUserId, async (oAuthClient) => {
            const calendar = google.calendar("v3");

            // Check if event already exists
            const existingEventId = await findEventByTodoId(clerkUserId, todo.id);
            if (existingEventId) {
                console.log(`Event already exists for todo ${todo.id}, updating instead`);
                return await updateTodoInCalendar(clerkUserId, { ...todo, completed: false });
            }

            // Create new event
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
                        createdAt: new Date().toISOString(),
                    },
                },
            };

            console.log('Creating calendar event...');
            const response = await calendar.events.insert({
                calendarId: 'primary',
                auth: oAuthClient,
                requestBody: eventResource,
            });

            if (!response.data.id) {
                throw new Error('Event created but no ID returned');
            }

            console.log(`✅ Todo added to calendar successfully: ${response.data.id}`);
            return {
                success: true,
                eventId: response.data.id,
                message: 'Todo added to calendar successfully',
            };
        });

    } catch (error: any) {
        console.error('❌ Error adding todo to calendar:', error);

        // Return user-friendly error messages
        if (error.message?.includes('connect your Google Calendar')) {
            return {
                success: false,
                error: error.message,
                message: 'Authentication required'
            };
        } else if (error.code === 403) {
            return {
                success: false,
                error: 'Permission denied. Please check calendar permissions.',
                message: 'Permission denied'
            };
        } else if (error.code === 429) {
            return {
                success: false,
                error: 'Rate limit exceeded. Please try again in a moment.',
                message: 'Rate limit exceeded'
            };
        }

        return {
            success: false,
            error: `Failed to add todo to calendar: ${error.message}`,
            message: 'Failed to add to calendar'
        };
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
        console.log(`📝 Updating todo in calendar: ${todo.title} (completed: ${todo.completed})`);

        return await executeWithTokenRetry(clerkUserId, async (oAuthClient) => {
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

            // Verify event still exists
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

            // Update existing event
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
                        updatedAt: new Date().toISOString(),
                    },
                },
            };

            console.log('Updating calendar event...');
            const response = await calendar.events.update({
                calendarId: 'primary',
                eventId: eventId,
                auth: oAuthClient,
                requestBody: eventResource,
            });

            console.log(`✅ Todo updated in calendar successfully: ${eventId}`);
            return {
                success: true,
                eventId: response.data?.id || eventId,
                message: 'Todo updated in calendar successfully',
            };
        });

    } catch (error: any) {
        console.error('❌ Error updating todo in calendar:', error);

        if (error.code === 404) {
            if (!todo.completed) {
                console.log('Event not found during update, creating new one');
                return await addTodoToCalendar(clerkUserId, todo);
            }
            return { success: true, message: 'Event not found, nothing to update' };
        }

        // Return user-friendly error messages
        if (error.message?.includes('connect your Google Calendar')) {
            return {
                success: false,
                error: error.message,
                message: 'Authentication required'
            };
        } else if (error.code === 403) {
            return {
                success: false,
                error: 'Permission denied. Please check calendar permissions.',
                message: 'Permission denied'
            };
        }

        return {
            success: false,
            error: `Failed to update todo in calendar: ${error.message}`,
            message: 'Failed to update calendar'
        };
    }
}

export async function deleteTodoFromCalendar(clerkUserId: string, todoId: string): Promise<CalendarOperationResult> {
    try {
        console.log(`🗑️ Deleting todo from calendar: ${todoId}`);

        return await executeWithTokenRetry(clerkUserId, async (oAuthClient) => {
            const calendar = google.calendar("v3");

            const eventId = await findEventByTodoId(clerkUserId, todoId);

            if (!eventId) {
                console.log('No calendar event found to delete');
                return { success: true, message: 'No calendar event found to delete' };
            }

            // Verify event exists before deletion
            try {
                await calendar.events.get({
                    calendarId: 'primary',
                    eventId: eventId,
                    auth: oAuthClient,
                });
            } catch (error: any) {
                if (error.code === 404) {
                    console.log('Event already deleted or not found');
                    return { success: true, message: 'Event already deleted or not found' };
                }
                throw error;
            }

            // Delete the event
            console.log('Deleting calendar event...');
            await calendar.events.delete({
                calendarId: 'primary',
                eventId: eventId,
                auth: oAuthClient,
            });

            // Verify deletion was successful
            try {
                await calendar.events.get({
                    calendarId: 'primary',
                    eventId: eventId,
                    auth: oAuthClient,
                });

                throw new Error('Event still exists after deletion attempt');
            } catch (error: any) {
                if (error.code === 404) {
                    console.log(`✅ Todo removed from calendar successfully: ${eventId}`);
                    return {
                        success: true,
                        message: 'Todo removed from calendar successfully',
                    };
                }
                throw error;
            }
        });

    } catch (error: any) {
        console.error('❌ Error deleting todo from calendar:', error);

        if (error.code === 404) {
            return { success: true, message: 'Event already deleted or not found' };
        }

        // Return user-friendly error messages
        if (error.message?.includes('connect your Google Calendar')) {
            return {
                success: false,
                error: error.message,
                message: 'Authentication required'
            };
        } else if (error.code === 403) {
            return {
                success: false,
                error: 'Permission denied. Please check calendar permissions.',
                message: 'Permission denied'
            };
        }

        return {
            success: false,
            error: `Failed to delete todo from calendar: ${error.message}`,
            message: 'Failed to delete from calendar'
        };
    }
}

// Enhanced batch operations with better error handling
export async function batchCalendarOperations(
    clerkUserId: string,
    operations: Array<() => Promise<CalendarOperationResult>>,
    delayMs: number = 200,
    maxConcurrent: number = 3
): Promise<Array<CalendarOperationResult>> {
    const results: Array<CalendarOperationResult> = [];
    
    console.log(`🔄 Starting batch operations: ${operations.length} operations`);

    // Process operations in chunks to avoid overwhelming the API
    for (let i = 0; i < operations.length; i += maxConcurrent) {
        const chunk = operations.slice(i, i + maxConcurrent);
        
        const chunkPromises = chunk.map(async (operation, index) => {
            try {
                // Add staggered delay to avoid rate limiting
                if (index > 0) {
                    await new Promise(resolve => setTimeout(resolve, delayMs * index));
                }
                
                const result = await operation();
                console.log(`✅ Batch operation ${i + index + 1} completed successfully`);
                return result;
            } catch (error: any) {
                console.error(`❌ Batch operation ${i + index + 1} failed:`, error.message);
                return {
                    success: false,
                    error: error.message || 'Unknown error occurred',
                    message: 'Batch operation failed'
                };
            }
        });

        const chunkResults = await Promise.all(chunkPromises);
        results.push(...chunkResults);

        // Add delay between chunks
        if (i + maxConcurrent < operations.length) {
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }

    const successCount = results.filter(r => r.success).length;
    const failureCount = results.filter(r => !r.success).length;
    
    console.log(`📊 Batch operations completed: ${successCount} successful, ${failureCount} failed`);
    return results;
}

// Utility function to test calendar connection
export async function testCalendarConnection(clerkUserId: string): Promise<CalendarOperationResult> {
    try {
        console.log('🔍 Testing calendar connection...');
        
        const client = await getOAuthClient(clerkUserId);
        const calendar = google.calendar("v3");
        
        const response = await calendar.calendarList.list({
            auth: client,
            maxResults: 1
        });

        console.log('✅ Calendar connection test successful');
        return {
            success: true,
            message: `Calendar connection successful. Found ${response.data.items?.length || 0} calendar(s).`
        };
    } catch (error: any) {
        console.error('❌ Calendar connection test failed:', error);
        return {
            success: false,
            error: error.message,
            message: 'Calendar connection failed'
        };
    }
}