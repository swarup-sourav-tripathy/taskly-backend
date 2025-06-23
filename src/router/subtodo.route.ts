import { Router } from "express";
import { requireAuth } from "@clerk/express";
import {
    addSubTodo,
    editSubTodo,
    deleteSubTodo,
    toggleSubTodo,
    maintainOrderOfSubtodo,
    getSubtodo,
    addSubTodos
} from "../controller/subTodo.controller";


const router = Router();

router.route('/add-subtodo').post(requireAuth(), addSubTodo);
router.route('/edit-subtodo/:todoId/subtodo-:subtodoId').put(requireAuth(), editSubTodo);  
router.route('/delete-subtodo/:todoId/subtodo-:subtodoId').delete(requireAuth(), deleteSubTodo);   
router.route('/toggle-subtodo/:todoId/subtodo-:subtodoId').put(requireAuth(), toggleSubTodo);
router.route('/maintain-order').put(requireAuth(), maintainOrderOfSubtodo);
router.route('/get-subtodo/:todoId').get(requireAuth(), getSubtodo);
router.route('/add-subtodos/:todoId').post(requireAuth() , addSubTodos)

export default router