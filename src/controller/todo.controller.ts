import prisma from "../utils/prisma";
import ApiError from "../utils/apiError";
import ApiResponse from "../utils/apiResponse";
import { Request, Response } from "express";
import asyncHandler from "../utils/asyncHandler";
import { getAuth, clerkClient } from "@clerk/express";
import { GoogleGenAI } from "@google/genai";
import { addTodoToCalendar, updateTodoInCalendar, deleteTodoFromCalendar } from "../services/googleCalendar";
import { title } from "process";


type SubTodoInput = {
    id: number;
    title: string;
    completed?: boolean;
    order: number;
};

type TodoInput = {
    id: string;
    title: string;
    time: string;
    date: string;
    categories: string[];
    subtodos: SubTodoInput[];
    starred: boolean;
    order: number;
}

const categories = ['General', 'Work', 'Personal', 'Wishlist', 'Birthday'];

const genAI = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || ""
});


const addTodoAndSubTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        // console.log(req.originalUrl,"url");

        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })


        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { todo, date, time, category, subtodos, starred } = req.body

        if (!todo || !date || !time || !category) {
            throw new ApiError(400, "Required credentials haven't received")
        }

        const lastTodo = await prisma.todo.findFirst({
            where: { userId },
            orderBy: { order: 'desc' },
            select: { order: true }
        });

        const newTodoOrder = lastTodo ? lastTodo.order + 1 : 0;

        const newTodo = await prisma.todo.create({
            data: {
                title: todo,
                time: time,
                date: date,
                categories: [...category],
                starredTask: starred,
                order: newTodoOrder,
                user: {
                    connect: {
                        id: user.id
                    }
                },
                completed: false,
                completedDate: null
            }
        })

        // console.log(user.todo, 'todo');


        if (!newTodo) {
            throw new ApiError(404, "Failed to create todo")
        }


        const createdSubTodos = await Promise.all(
            subtodos.map(async (subTodo: SubTodoInput) => {
                const lastSubTodo = await prisma.subTodo.findFirst({
                    where: { todoId: newTodo.id },
                    orderBy: { order: 'desc' },
                    select: { order: true }
                });

                const newSubTodoOrder = lastSubTodo ? lastSubTodo.order + 1 : 0;

                return await prisma.subTodo.create({
                    data: {
                        id: `${subTodo.id}`,
                        title: subTodo.title,
                        completed: subTodo.completed ?? false,
                        order: newSubTodoOrder,
                        todo: {
                            connect: { id: newTodo.id }
                        }
                    }
                });
            })
        );


        if (!createdSubTodos) {
            throw new ApiError(404, "Failed to create subtodo")
        }

        const calendarTodo = {
            id: newTodo.id,
            title: newTodo.title,
            date: newTodo.date,
            time: newTodo.time,
            categories: newTodo.categories
        }

        await addTodoToCalendar(userId, calendarTodo)

        return res.status(201).json(new ApiResponse(201, {
            message: "Todo created successfully",
            todo: newTodo,
            subTodos: createdSubTodos
        }, "Todo created successfully"));

    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message);

    }
})

const editTitle = asyncHandler(async (req: Request, res: Response) => {
    try {

        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { title, todoId } = req.body;
        if (!title || !todoId) {
            throw new ApiError(400, "Title and todoId required.")
        }

        const updatedTodo = await prisma.todo.update({
            where: { id: todoId, userId: user.id },
            data: { title },
        });

        if (!updatedTodo) {
            throw new ApiError(404, "Failed to update title of todo.")
        }

        const calendarTodo = {
            id: updatedTodo.id,
            title: updatedTodo.title,
            date: updatedTodo.date,
            time: updatedTodo.time,
            categories: updatedTodo.categories,
            completed: updatedTodo.completed
        }

        await updateTodoInCalendar(userId, calendarTodo)

        return res
            .status(201)
            .json(new ApiResponse(201, updatedTodo, "Title updated succesfully"))
    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }

});

const updateTodoTimeFeatures = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })


        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { date, time } = req.body
        const { todoId } = req.params

        if (!date || !time) {
            throw new ApiError(400, "New date and time needed.")
        }

        if (!todoId) {
            throw new ApiError(400, "TodoId must required.")
        }


        const updatedTodo = await prisma.todo.update({
            where: {
                id: todoId,
                userId: user.id
            },
            data: {
                date: date,
                time: time
            }
        })

        if (!updatedTodo) {
            throw new ApiError(404, "Unable to update todo.")
        }

        const calendarTodo = {
            id: updatedTodo.id,
            title: updatedTodo.title,
            date: updatedTodo.date,
            time: updatedTodo.time,
            categories: updatedTodo.categories,
            completed: updatedTodo.completed
        }

        await updateTodoInCalendar(userId, calendarTodo)

        return res.status(201)
            .json(new ApiResponse(201, updatedTodo, "Todo updated successfully."))

    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message);
    }
})

const updateTodoCategoryFeatures = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { category } = req.body
        const { todoId } = req.params

        console.log(req.params, "ok", req.body);


        if (!todoId || !category || !Array.isArray(category) || category.length === 0) {
            throw new ApiError(400, "Category or Todo ID is missing or invalid.");
        }

        const updatedCategoryTodo = await prisma.todo.update({
            where: {
                id: todoId,
                userId: user.id
            },
            data: {
                categories: category
            }
        })

        if (!updatedCategoryTodo) {
            throw new ApiError(404, "Failed to update category.")
        }

        const calendarTodo = {
            id: updatedCategoryTodo.id,
            title: updatedCategoryTodo.title,
            date: updatedCategoryTodo.date,
            time: updatedCategoryTodo.time,
            categories: updatedCategoryTodo.categories,
            completed: updatedCategoryTodo.completed
        }

        await updateTodoInCalendar(userId, calendarTodo)

        return res.status(201).json(new ApiResponse(201, updatedCategoryTodo, "Category updated Sucessfully."))
    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message);
    }
})

const updateStarredTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { starredTask, todoId } = req.body;

        console.log(starredTask, todoId, "body");


        if (!todoId || typeof starredTask !== 'boolean') {
            throw new ApiError(400, "Required credentials haven't received")
        }

        const updatedStarredTaskTodo = await prisma.todo.update({
            where: {
                id: todoId,
                userId: user.id
            },
            data: {
                starredTask: starredTask
            }
        })

        if (!updatedStarredTaskTodo) {
            throw new ApiError(404, "Failed to update starred task")
        }

        return res
            .status(201)
            .json(new ApiResponse(201, updatedStarredTaskTodo, "Starred task updated succesfully"))
    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
})


const deleteTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { todoId } = req.params;

        if (!todoId) {
            throw new ApiError(400, "Required credentials haven't received.")
        }

        const todoToDelete = await prisma.todo.findUnique({
            where: {
                id: todoId,
                userId: userId
            }
        });

        if (!todoToDelete) {
            throw new ApiError(404, "Todo not found or doesn't belong to user");
        }

        await prisma.$transaction(async (tx) => {

            await tx.subTodo.deleteMany({
                where: { todoId: todoId }
            })

            await tx.todo.delete({
                where: {
                    id: todoId,
                    userId: userId
                }
            });

            await tx.todo.updateMany({
                where: {
                    userId: userId,
                    order: {
                        gt: todoToDelete.order
                    }
                },
                data: {
                    order: {
                        decrement: 1
                    }
                }
            });
        });

        await deleteTodoFromCalendar(userId, todoId)

        return res.status(200).json(
            new ApiResponse(200, null, "Todo deleted successfully and order updated")
        );

    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
});

const getTodos = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const allTodos = await prisma.todo.findMany({
            where: {
                userId: user.id
            },
            orderBy: {
                order: 'asc'
            },
        })

        return res
            .status(200)
            .json(new ApiResponse(200, allTodos, "All todos of user."))

    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
});

const getStarredTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const allStarredTodos = await prisma.todo.findMany({
            where: {
                userId: user.id,
                starredTask: true,
            },
            orderBy: {
                order: 'asc'
            }
        })

        return res
            .status(200)
            .json(new ApiResponse(200, allStarredTodos, "All todos of user."))
    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
})

const getCategoryTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
        // console.log(userId, 'userId');

        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { category } = req.params;
        console.log(category, "ct");


        if (!category) {
            throw new ApiError(401, "Category type is required.")
        }

        const categoryTodos = await prisma.todo.findMany({
            where: {
                userId: user.id,
                categories: {
                    has: `${category}`
                }
            },
            orderBy: {
                order: 'asc'
            }
        });

        console.log(categoryTodos, "CATT");

        return res.status(200)
            .json(new ApiResponse(200, categoryTodos, `${category} category todos fetched successfully.`))


    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
})

const maitainOrderOfTodo = asyncHandler(async (req: Request, res: Response) => {
    try {

        const { userId } = getAuth(req);
        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })

        console.log(user, 'us');

        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { todos } = req.body;


        if (!todos?.length) throw new ApiError(400, "No todos provided");

        const updatedTodos = await prisma.$transaction(
            todos.map((todo: TodoInput) =>


                prisma.todo.update({
                    where: { id: todo.id, userId: user.id },
                    data: { order: todo.order }
                })
            )
        );

        if (!updatedTodos) {
            throw new ApiError(404, "Failed to update todos order");

        }

        res.status(200).json(new ApiResponse(200, updatedTodos, "Order updated"));

    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
})

const toggleTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { todoId } = req.params;
        const { completionStatus } = req.body;
        if (!todoId) {
            throw new ApiError(400, "Todo ID and SubTodo ID are required");
        }

        if (typeof completionStatus !== 'boolean') {
            throw new ApiError(400, "Completion status is required");
        }

        const { userId } = getAuth(req);
        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })
        if (!user) {
            throw new ApiError(404, "User not found");
        }
        const todo = await prisma.todo.findUnique({
            where: {
                id: todoId,
                userId: user.id
            }
        });
        if (!todo) {
            throw new ApiError(404, "Todo not found");
        }

        const updatedTodo = await prisma.todo.update({
            where: {
                id: todoId,
                userId: user.id
            },
            data: {
                completed: completionStatus,
                completedDate: completionStatus === true ? new Date() : null
            }
        });

        if (!updatedTodo) {
            throw new ApiError(404, "SubTodo not found");
        }

        const calendarTodo = {
            id: updatedTodo.id,
            title: updatedTodo.title,
            date: updatedTodo.date,
            time: updatedTodo.time,
            categories: updatedTodo.categories,
            completed: updatedTodo.completed
        }

        await updateTodoInCalendar(userId, calendarTodo)

        return res.status(200)
            .json(new ApiResponse(200, updatedTodo, "SubTodo toggled successfully"));

    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

const getWeeklyCompletedTodoCount = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req);
        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })
        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const now = new Date();
        const startOfWeek = new Date(now);
        startOfWeek.setHours(0, 0, 0, 0);
        startOfWeek.setDate(now.getDate() - now.getDay());
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 7);

        const completedTodos = await prisma.todo.findMany({
            where: {
                userId: user.id,
                completed: true,
                completedDate: {
                    gte: startOfWeek,
                    lt: endOfWeek,
                },
            },
            select: {
                completedDate: true,
            },
        });
        const dayCounts = {
            Sun: 0,
            Mon: 0,
            Tue: 0,
            Wed: 0,
            Thu: 0,
            Fri: 0,
            Sat: 0,
        };

        completedTodos.forEach(todo => {
            const day = todo.completedDate?.toLocaleDateString('en-US', { weekday: 'short' });
            if (day && day in dayCounts) {
                dayCounts[day as keyof typeof dayCounts]++;
            }
        });

        const response = {
            weekStart: startOfWeek.toISOString(),
            weekEnd: endOfWeek.toISOString(),
            dayCounts,
        }

        return res.status(201).json(new ApiResponse(201, response, "Completed Todo of this week fetched."))
    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

const getUncompletedTodoCount = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req);
        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })
        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const totalCompletedTodos = await prisma.todo.count({
            where: { userId: user.id, completed: true }
        });

        const uncompletedByCategory = await Promise.all(
            categories.map(category =>
                prisma.todo.count({
                    where: {
                        userId: user.id,
                        categories: {
                            has: category
                        },
                        completed: false
                    }
                })
            )
        );

        const totalUncompletedTodos = await prisma.todo.count({
            where: { userId: user.id, completed: false }
        });

        const categoryData = categories.map((category, index) => ({
            category,
            uncompleted: uncompletedByCategory[index],
        }));

        const response = {
            completed: totalCompletedTodos,
            unCompleted: totalUncompletedTodos,
            categoryData
        }

        console.log(response, "res");


        return res.status(201).json(new ApiResponse(201, response, "All completed & uncompleted todo count fetched."))

    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

const getUncompletedTodoDate = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req);
        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })
        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { date, month, year } = req.query

        let startDate: Date | undefined;
        let endDate: Date | undefined;

        if (date) {
            const selectedDate = new Date(date as string);
            startDate = new Date(selectedDate.setHours(0, 0, 0, 0));
            endDate = new Date(selectedDate.setHours(23, 59, 59, 999));
        } else if (month && year) {
            const monthNum = parseInt(month as string);
            const yearNum = parseInt(year as string);
            startDate = new Date(yearNum, monthNum - 1, 1);
            endDate = new Date(yearNum, monthNum, 0, 23, 59, 59, 999);
        } else {
            throw new ApiError(400, "Either date or month/year parameters are required");
        }

        const unCompletedTodos = await prisma.todo.findMany({
            where: {
                userId: user.id,
                completed: false,
                date: {
                    gte: startDate,
                    lte: endDate
                }
            }, orderBy: {
                order: "asc"
            }
        })

        return res.status(201).json(new ApiResponse(201, unCompletedTodos, "Uncompleted todos according to date fetched."))

    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

const suggestSubtodos = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req);
        if (!userId) {
            throw new ApiError(401, "Unauthorized access");
        }
        const user = await prisma.user.findUnique({
            where: {
                id: userId
            }
        })
        if (!user) {
            throw new ApiError(404, "User not found");
        }

        const { todo } = req.body

        if (!todo) {
            throw new ApiError(400, "Todo is required.")
        }

        const model = await genAI.models.generateContentStream({
            model: "gemini-2.5-flash",
            contents: `
            Based on the following main todo: "${todo}", suggest 4 to 5 specific(2-3 words each), actionable subtasks that would help accomplish this goal. 
            Format the response as a single string with each subtask separated by '||'. 
            Make the subtasks practical, measurable, and relevant to the main todo.
            Example format: "Subtodo 1||Subtodo 2||Subtodo 3"
        `,
            config: {
                temperature: 0.9,
                topP: 1,
                topK: 32,
                maxOutputTokens: 2048,
            }
        });

        let subtodos: Array<{ id: number, title: string, completed: boolean }> = [];

        for await (const chunk of model) {
            subtodos = chunk.text?.split("||")
                .map((text, index) => ({
                    title: text,
                    id: Date.now() + index,
                    completed: false
                })) || []
        }

        console.log(subtodos, "AI2");
        if (subtodos?.length === 0) {
            throw new ApiError(400, "Failed to generate subtods.")
        }

        return res.status(201).json(new ApiResponse(201, subtodos, "Subtods for todo generated."))

    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

export {
    addTodoAndSubTodo,
    editTitle,
    updateStarredTodo,
    deleteTodo,
    getTodos,
    getStarredTodo,
    getCategoryTodo,
    maitainOrderOfTodo,
    toggleTodo,
    updateTodoTimeFeatures,
    updateTodoCategoryFeatures,
    getWeeklyCompletedTodoCount,
    getUncompletedTodoCount,
    getUncompletedTodoDate,
    suggestSubtodos
}