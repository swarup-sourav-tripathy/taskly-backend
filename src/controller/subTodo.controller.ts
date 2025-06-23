import prisma from "../utils/prisma";
import ApiError from "../utils/apiError";
import ApiResponse from "../utils/apiResponse";
import { Request, Response } from "express";
import asyncHandler from "../utils/asyncHandler";
import { getAuth, clerkClient } from "@clerk/express";

type SubTodoInput = {
    id: number;
    title: string;
    completed?: boolean;
    order: number;
};


const addSubTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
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

        const { subtodo, todoId } = req.body;
        if (!subtodo || !todoId) {
            throw new ApiError(400, "SubTodo and Todo ID are required");
        }

        const todo = await prisma.todo.findUnique({
            where: {
                id: todoId,
                userId: user.id
            }
        })
        if (!todo) {
            throw new ApiError(404, "Todo not found");
        }

        const lastSubTodo = await prisma.subTodo.findFirst({
            where: { todoId: todoId },
            orderBy: { order: 'desc' },
            select: { order: true }
        });

        const newSubTodoOrder = lastSubTodo ? lastSubTodo.order + 1 : 0;
        console.log(newSubTodoOrder, "subOrder");


        const newSubTodo = await prisma.subTodo.create({
            data: {
                id: subtodo.id,
                title: subtodo.title,
                completed: subtodo.completed,
                order: newSubTodoOrder,
                todo: {
                    connect: { id: todoId }
                }
            }
        })

        if (!newSubTodo) {
            throw new ApiError(404, "Failed to add a new subtodo.")
        }

        return res.status(201)
            .json(new ApiResponse(201, newSubTodo, "Subtodo added succesfully."))

    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message);
    }
})

const editSubTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { todoId, subtodoId } = req.params
        const { title } = req.body
        if (!todoId || !subtodoId || !title) {
            throw new ApiError(400, "Todo ID, SubTodo ID and Title are required");
        }

        const { userId } = getAuth(req)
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
        })
        if (!todo) {
            throw new ApiError(404, "Todo not found");
        }

        const updatedSubTodo = await prisma.subTodo.update({
            where: {
                id: subtodoId,
                todoId: todo.id
            },

            data: {
                title
            }
        })

        if (!updatedSubTodo) {
            throw new ApiError(404, "Error in updating subTodo.");
        }

        return res.status(200)
            .json(new ApiResponse(200, updatedSubTodo, "SubTodo updated successfully"));

    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

const deleteSubTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { todoId, subtodoId } = req.params;
        if (!todoId || !subtodoId) {
            throw new ApiError(400, "Todo ID and SubTodo ID are required");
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

        const subTodoToDelete = await prisma.subTodo.findUnique({
            where: {
                id: subtodoId,
                todoId,
            }
        });

        if (!subTodoToDelete) {
            throw new ApiError(404, "SubTodo not found or doesn't belong to todo");
        }

        await prisma.$transaction(async (tx) => {
            await tx.subTodo.delete({
                where: {
                    id: subtodoId,
                    todoId: todoId
                }
            });

            await tx.subTodo.updateMany({
                where: {
                    todoId: todoId,
                    order: {
                        gt: subTodoToDelete.order
                    }
                },
                data: {
                    order: {
                        decrement: 1
                    }
                }
            });
        });


        return res.status(200)
            .json(new ApiResponse(200, null, "SubTodo deleted successfully"));

    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

const toggleSubTodo = asyncHandler(async (req: Request, res: Response) => {
    try {
        console.log(req.params, "pm");

        const { todoId, subtodoId } = req.params;
        const { completionStatus } = req.body;
        if (!todoId || !subtodoId) {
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

        const updatedSubTodo = await prisma.subTodo.update({
            where: {
                id: subtodoId,
                todoId: todo.id
            },
            data: {
                completed: completionStatus
            }
        });

        if (!updatedSubTodo) {
            throw new ApiError(404, "SubTodo not found");
        }



        return res.status(200)
            .json(new ApiResponse(200, updatedSubTodo, "SubTodo toggled successfully"));

    } catch (error: any) {
        console.error(error);
        throw new ApiError(500, error.message);
    }
})

const maintainOrderOfSubtodo = asyncHandler(async (req: Request, res: Response) => {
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

        const { subtodos, todoId } = req.body;


        if (!subtodos?.length || !todoId) throw new ApiError(400, "Either subtodos or todoId not provided");

        const updatedSubTodos = await prisma.$transaction(
            subtodos.map((subtodo: SubTodoInput) =>
                prisma.subTodo.update({
                    where: { id: `${subtodo.id}`, todoId: todoId },
                    data: { order: subtodo.order }
                })
            )
        );

        if (!updatedSubTodos) {
            throw new ApiError(404, "Error in updating subTodos order.");

        }

        res.status(200).json(new ApiResponse(200, updatedSubTodos, "Order updated"));
    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
})

const getSubtodo = asyncHandler(async (req: Request, res: Response) => {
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

        const { todoId } = req.params;

        const allSubTodo = await prisma.subTodo.findMany({
            where: {
                todoId: todoId
            },
            orderBy: {
                order: 'asc'
            }
        })

        if (!allSubTodo) throw new ApiError(404, "failed to fetch subtodos.")

        return res.status(200)
            .json(new ApiResponse(200, allSubTodo, "All Subtodos fetched."))
    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message)
    }
})

const addSubTodos = asyncHandler(async (req: Request, res: Response) => {
    try {
        const { userId } = getAuth(req)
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

        const { todoId } = req.params;
        const { subtodos } = req.body;

        const createdSubTodos = await Promise.all(
            subtodos.map(async (subTodo: SubTodoInput) => {
                const lastSubTodo = await prisma.subTodo.findFirst({
                    where: { todoId },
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
                            connect: { id: todoId }
                        }
                    }
                });
            })
        );

        if (!createdSubTodos) {
            throw new ApiError(404, "Failed to create subtodo")
        }

        return res.status(201).json(new ApiResponse(201,createdSubTodos, "New Subtodos created."))
    } catch (error: any) {
        console.log(error);
        throw new ApiError(500, error.message);
    }
})

export {
    addSubTodo,
    editSubTodo,
    deleteSubTodo,
    toggleSubTodo,
    maintainOrderOfSubtodo,
    getSubtodo,
    addSubTodos
}

