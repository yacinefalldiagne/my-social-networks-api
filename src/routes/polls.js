import { Router } from "express";
import { z } from "zod";
import { fail, idParam, idSchema, isEventParticipant, parse, requireEvent, requireEventOrganizer, requireEventParticipant, requireRow, sendData, text, timestamp } from "../http.js";

const questionInput = z.object({ prompt: text(500), options: z.array(text(160)).min(2).max(20) }).strict();
const createSchema = z.object({ eventId: idSchema, createdById: idSchema, title: text(200), endsAt: z.string().datetime({ offset: true }).nullable().optional(), questions: z.array(questionInput).min(1).max(20) }).strict();
const addQuestionSchema = questionInput;

export function pollRoutes(db) {
  const router = Router();
  const getPoll = (id) => requireRow(db.prepare("SELECT * FROM polls WHERE id = ?").get(id), "Sondage");
  const detail = (id) => {
    const poll = getPoll(id);
    const questions = db.prepare("SELECT * FROM poll_questions WHERE poll_id = ? ORDER BY position, id").all(id).map((question) => ({
      ...question,
      options: db.prepare(`SELECT o.*, (SELECT COUNT(*) FROM poll_answers a WHERE a.option_id = o.id) AS votes FROM poll_options o WHERE o.question_id = ? ORDER BY o.position, o.id`).all(question.id),
    }));
    return { ...poll, questions };
  };
  const assertOpen = (poll) => {
    if (poll.ends_at && new Date(poll.ends_at) <= new Date()) fail(409, "POLL_CLOSED", "Ce sondage est terminé.");
  };
  const requirePollOrganizer = (poll, userId) => requireEventOrganizer(db, poll.event_id, userId);
  const addQuestion = (pollId, question, position) => {
    const questionId = Number(db.prepare("INSERT INTO poll_questions (poll_id, prompt, position) VALUES (?, ?, ?)").run(pollId, question.prompt, position).lastInsertRowid);
    const addOption = db.prepare("INSERT INTO poll_options (question_id, label, position) VALUES (?, ?, ?)");
    question.options.forEach((label, index) => addOption.run(questionId, label, index));
  };

  router.get("/polls", (req, res) => {
    const eventId = req.query.eventId ? idParam(req.query.eventId, "eventId") : null;
    const polls = eventId ? db.prepare("SELECT id FROM polls WHERE event_id = ? ORDER BY id").all(eventId) : db.prepare("SELECT id FROM polls ORDER BY id").all();
    return sendData(res, polls.map(({ id }) => detail(id)));
  });
  router.post("/polls", (req, res) => {
    const input = parse(createSchema, req.body);
    requireEvent(db, input.eventId);
    requireEventOrganizer(db, input.eventId, input.createdById);
    const createdAt = timestamp();
    const pollId = Number(db.prepare("INSERT INTO polls (event_id, created_by_id, title, ends_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(input.eventId, input.createdById, input.title, input.endsAt ?? null, createdAt, createdAt).lastInsertRowid);
    input.questions.forEach((question, index) => addQuestion(pollId, question, index));
    return sendData(res, detail(pollId), 201);
  });
  router.get("/polls/:id", (req, res) => sendData(res, detail(idParam(req.params.id))));
  router.put("/polls/:id", (req, res) => {
    const id = idParam(req.params.id);
    const poll = getPoll(id);
    const input = parse(z.object({ userId: idSchema, title: text(200).optional(), endsAt: z.string().datetime({ offset: true }).nullable().optional() }).strict().refine((value) => value.title !== undefined || value.endsAt !== undefined), req.body);
    requirePollOrganizer(poll, input.userId);
    const columns = [];
    const values = [];
    if (input.title !== undefined) { columns.push("title = ?"); values.push(input.title); }
    if (input.endsAt !== undefined) { columns.push("ends_at = ?"); values.push(input.endsAt); }
    db.prepare(`UPDATE polls SET ${columns.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, timestamp(), id);
    return sendData(res, detail(id));
  });
  router.delete("/polls/:id", (req, res) => {
    const id = idParam(req.params.id);
    const poll = getPoll(id);
    const userId = idParam(req.query.userId, "userId");
    requirePollOrganizer(poll, userId);
    db.prepare("DELETE FROM polls WHERE id = ?").run(id);
    return res.status(204).end();
  });

  router.post("/polls/:id/questions", (req, res) => {
    const id = idParam(req.params.id);
    const poll = getPoll(id);
    const input = parse(z.object({ userId: idSchema, ...addQuestionSchema.shape }).strict(), req.body);
    requirePollOrganizer(poll, input.userId);
    const position = db.prepare("SELECT COUNT(*) AS count FROM poll_questions WHERE poll_id = ?").get(id).count;
    addQuestion(id, input, position);
    return sendData(res, detail(id), 201);
  });
  router.put("/poll-questions/:id", (req, res) => {
    const questionId = idParam(req.params.id);
    const question = requireRow(db.prepare("SELECT * FROM poll_questions WHERE id = ?").get(questionId), "Question");
    const poll = getPoll(question.poll_id);
    const input = parse(z.object({ userId: idSchema, prompt: text(500) }).strict(), req.body);
    requirePollOrganizer(poll, input.userId);
    db.prepare("UPDATE poll_questions SET prompt = ? WHERE id = ?").run(input.prompt, questionId);
    return sendData(res, detail(poll.id));
  });
  router.delete("/poll-questions/:id", (req, res) => {
    const questionId = idParam(req.params.id);
    const question = requireRow(db.prepare("SELECT * FROM poll_questions WHERE id = ?").get(questionId), "Question");
    const poll = getPoll(question.poll_id);
    const userId = idParam(req.query.userId, "userId");
    requirePollOrganizer(poll, userId);
    if (db.prepare("SELECT COUNT(*) AS count FROM poll_questions WHERE poll_id = ?").get(poll.id).count <= 1) fail(409, "POLL_REQUIRES_QUESTION", "Un sondage doit conserver au moins une question.");
    db.prepare("DELETE FROM poll_questions WHERE id = ?").run(questionId);
    return res.status(204).end();
  });
  router.post("/poll-questions/:id/options", (req, res) => {
    const questionId = idParam(req.params.id);
    const question = requireRow(db.prepare("SELECT * FROM poll_questions WHERE id = ?").get(questionId), "Question");
    const poll = getPoll(question.poll_id);
    const input = parse(z.object({ userId: idSchema, label: text(160) }).strict(), req.body);
    requirePollOrganizer(poll, input.userId);
    const position = db.prepare("SELECT COUNT(*) AS count FROM poll_options WHERE question_id = ?").get(questionId).count;
    db.prepare("INSERT INTO poll_options (question_id, label, position) VALUES (?, ?, ?)").run(questionId, input.label, position);
    return sendData(res, detail(poll.id), 201);
  });
  router.put("/poll-options/:id", (req, res) => {
    const optionId = idParam(req.params.id);
    const option = requireRow(db.prepare("SELECT * FROM poll_options WHERE id = ?").get(optionId), "Option");
    const question = requireRow(db.prepare("SELECT * FROM poll_questions WHERE id = ?").get(option.question_id), "Question");
    const poll = getPoll(question.poll_id);
    const input = parse(z.object({ userId: idSchema, label: text(160) }).strict(), req.body);
    requirePollOrganizer(poll, input.userId);
    db.prepare("UPDATE poll_options SET label = ? WHERE id = ?").run(input.label, optionId);
    return sendData(res, detail(poll.id));
  });
  router.delete("/poll-options/:id", (req, res) => {
    const optionId = idParam(req.params.id);
    const option = requireRow(db.prepare("SELECT * FROM poll_options WHERE id = ?").get(optionId), "Option");
    const question = requireRow(db.prepare("SELECT * FROM poll_questions WHERE id = ?").get(option.question_id), "Question");
    const poll = getPoll(question.poll_id);
    const userId = idParam(req.query.userId, "userId");
    requirePollOrganizer(poll, userId);
    if (db.prepare("SELECT COUNT(*) AS count FROM poll_options WHERE question_id = ?").get(question.id).count <= 2) fail(409, "QUESTION_REQUIRES_TWO_OPTIONS", "Chaque question doit conserver au moins deux choix.");
    db.prepare("DELETE FROM poll_options WHERE id = ?").run(optionId);
    return res.status(204).end();
  });

  router.get("/polls/:id/votes", (req, res) => {
    const id = idParam(req.params.id);
    getPoll(id);
    const userId = req.query.userId ? idParam(req.query.userId, "userId") : null;
    const rows = db.prepare(`SELECT a.question_id, a.user_id, a.option_id, o.label AS option_label, a.updated_at FROM poll_answers a JOIN poll_options o ON o.id = a.option_id JOIN poll_questions q ON q.id = a.question_id WHERE q.poll_id = ?${userId ? " AND a.user_id = ?" : ""} ORDER BY a.user_id, a.question_id`).all(...(userId ? [id, userId] : [id]));
    return sendData(res, rows);
  });
  router.post("/polls/:id/votes", (req, res) => {
    const id = idParam(req.params.id);
    const poll = getPoll(id);
    assertOpen(poll);
    const input = parse(z.object({ userId: idSchema, answers: z.array(z.object({ questionId: idSchema, optionId: idSchema }).strict()).min(1) }).strict(), req.body);
    requireEventParticipant(db, poll.event_id, input.userId);
    const questions = db.prepare("SELECT id FROM poll_questions WHERE poll_id = ?").all(id).map(({ id: questionId }) => questionId);
    const answered = input.answers.map(({ questionId }) => questionId);
    if (new Set(answered).size !== answered.length) fail(400, "DUPLICATE_QUESTION_ANSWER", "Une seule réponse par question est autorisée.");
    if (answered.length !== questions.length || questions.some((questionId) => !answered.includes(questionId))) fail(400, "ALL_QUESTIONS_REQUIRED", "Une réponse doit être fournie pour chaque question.");
    for (const answer of input.answers) {
      const option = db.prepare("SELECT question_id FROM poll_options WHERE id = ?").get(answer.optionId);
      if (!option || option.question_id !== answer.questionId || !questions.includes(answer.questionId)) fail(400, "INVALID_POLL_OPTION", "Chaque choix doit appartenir à sa question dans ce sondage.");
    }
    const save = db.transaction(() => {
      const statement = db.prepare(`INSERT INTO poll_answers (question_id, user_id, option_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(question_id, user_id) DO UPDATE SET option_id = excluded.option_id, updated_at = excluded.updated_at`);
      for (const answer of input.answers) statement.run(answer.questionId, input.userId, answer.optionId, timestamp());
    });
    save();
    return sendData(res, db.prepare(`SELECT a.question_id, a.user_id, a.option_id, o.label AS option_label, a.updated_at FROM poll_answers a JOIN poll_options o ON o.id = a.option_id JOIN poll_questions q ON q.id = a.question_id WHERE q.poll_id = ? AND a.user_id = ? ORDER BY a.question_id`).all(id, input.userId));
  });
  router.delete("/polls/:id/votes/:userId", (req, res) => {
    const id = idParam(req.params.id);
    const poll = getPoll(id);
    const userId = idParam(req.params.userId, "userId");
    requireEventParticipant(db, poll.event_id, userId);
    db.prepare("DELETE FROM poll_answers WHERE user_id = ? AND question_id IN (SELECT id FROM poll_questions WHERE poll_id = ?)").run(userId, id);
    return res.status(204).end();
  });
  return router;
}
