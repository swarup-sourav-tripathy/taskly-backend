import { Router } from "express";
import { requireAuth } from "@clerk/express";
import {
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
} from "../controller/todo.controller";

const router = Router();

router.route('/add-todo').post(requireAuth(), addTodoAndSubTodo)
router.route('/edit-todo').put(requireAuth(), editTitle)
router.route('/starred-todo').put(requireAuth(), updateStarredTodo)
router.route('/delete-todo/:todoId').delete(requireAuth(), deleteTodo)
router.route('/get-todos').get(requireAuth(), getTodos)
router.route('/getstarred-todos').get(requireAuth(), getStarredTodo)
router.route('/getcategory-todos/:category').get(requireAuth(), getCategoryTodo)
router.route('/maintain-order').put(requireAuth(), maitainOrderOfTodo)
router.route('/toggle-todo/:todoId').put(requireAuth(), toggleTodo)
router.route('/update-todotime/:todoId').put(requireAuth(), updateTodoTimeFeatures)
router.route('/update-todocategory/:todoId').put(requireAuth(), updateTodoCategoryFeatures)
router.route('/getcompletedtodo').get(requireAuth(), getWeeklyCompletedTodoCount)
router.route('/getnoncompletedtodo').get(requireAuth(), getUncompletedTodoCount)
router.route('/uncompletedtododate').get(requireAuth(), getUncompletedTodoDate)
router.route('/suggestsubtodo').post(requireAuth() , suggestSubtodos)

export default router;