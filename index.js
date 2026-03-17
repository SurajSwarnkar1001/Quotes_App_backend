const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const admin = require('firebase-admin'); // Added for Auth
require('dotenv').config();

/*
// TODO: Download serviceAccountKey.json from Firebase Console
// and put it in the server folder, then uncomment this.
const serviceAccount = require("./serviceAccountKey.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});
*/

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());

// Enhanced JSON logging middleware
app.use(express.json());
app.use((req, res, next) => {
  if (req.method === 'POST') {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    console.log('Headers:', JSON.stringify(req.headers, null, 2));
    console.log('Body:', JSON.stringify(req.body, null, 2));
  }
  next();
});

// Auth Middleware (Uncomment after setting up serviceAccountKey.json)
/*
const verifyToken = async (req, res, next) => {
  const token = req.headers.authorization?.split('Bearer ')[1];
  if (!token) return res.status(401).json({ error: 'No token provided' });
  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    req.userId = decodedToken.uid;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Invalid token' });
  }
};
*/

// MongoDB Connection
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb+srv://Cluster0:YOUR_PASSWORD@cluster0.mongodb.net/ai_quote_generator?retryWrites=true&w=majority';

mongoose.connect(MONGODB_URI)
  .then(() => console.log('✅ Connected to MongoDB Atlas'))
  .catch(err => console.error('❌ MongoDB Connection Error:', err));

// Quote Schema
const QuoteSchema = new mongoose.Schema({
  userId: { type: String, required: true }, // Filter by user
  id: String,
  _id: String,
  content: { type: String, required: true },
  author: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

const Quote = mongoose.model('Quote', QuoteSchema);

// User Settings Schema
const UserSettingsSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  alignment: { type: String, default: 'center' },
  fontFamily: { type: String, default: 'Serif' },
  gradientIndex: { type: Number, default: 0 },
  letterSpacing: { type: Number, default: 0 },
  // Whether Daily Inspiration notifications are enabled for this user
  // Default true so new users start with notifications on
  dailyNotificationsEnabled: { type: Boolean, default: true },
  avatarIndex: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now }
});

const UserSettings = mongoose.model('UserSettings', UserSettingsSchema);

// User Stats Schema (for Streak and Activity)
const UserStatsSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  streakCount: { type: Number, default: 1 },
  lastActiveDate: { type: Date, default: Date.now },
  totalSaved: { type: Number, default: 0 }, // We can also query Quote group by userId
  updatedAt: { type: Date, default: Date.now }
});

const UserStats = mongoose.model('UserStats', UserStatsSchema);

// API Routes

// User Settings Routes
app.get('/api/user-settings', async (req, res) => {
  try {
    const userId = req.headers['user-id'];
    console.log('GET /api/user-settings - userId:', userId);

    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    let settings = await UserSettings.findOne({ userId });
    if (!settings) {
      console.log('No settings found for user, returning defaults');
      settings = {
        userId,
        alignment: 'center',
        fontFamily: 'Serif',
        gradientIndex: 0,
        letterSpacing: 0,
        dailyNotificationsEnabled: true
      };
    }
    res.json(settings);
  } catch (error) {
    console.error('SERVER ERROR (GET /api/user-settings):', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/user-settings', async (req, res) => {
  try {
    const userId = req.headers['user-id'];
    console.log('POST /api/user-settings - userId:', userId);
    console.log('POST /api/user-settings - body:', req.body);

    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const {
      alignment,
      fontFamily,
      gradientIndex,
      letterSpacing,
      dailyNotificationsEnabled,
      avatarIndex
    } = req.body;

    const updates = { updatedAt: Date.now() };
    if (alignment !== undefined) updates.alignment = alignment;
    if (fontFamily !== undefined) updates.fontFamily = fontFamily;
    if (gradientIndex !== undefined) updates.gradientIndex = gradientIndex;
    if (letterSpacing !== undefined) updates.letterSpacing = letterSpacing;
    if (dailyNotificationsEnabled !== undefined) {
      updates.dailyNotificationsEnabled = !!dailyNotificationsEnabled;
    }
    if (avatarIndex !== undefined) updates.avatarIndex = avatarIndex;

    const settings = await UserSettings.findOneAndUpdate(
      { userId },
      updates,
      { upsert: true, new: true }
    );

    console.log('Settings updated successfully:', settings);
    res.json(settings);
  } catch (error) {
    console.error('SERVER ERROR (POST /api/user-settings):', error);
    res.status(500).json({ error: error.message });
  }
});

// Get all favorites
app.get('/api/favorites', async (req, res) => {
  try {
    const userId = req.headers['user-id'];
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const quotes = await Quote.find({ userId }).sort({ createdAt: -1 });
    res.json(quotes);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Save a favorite
app.post('/api/favorites', async (req, res) => {
  try {
    const { id, _id, content, author } = req.body;
    const userId = req.headers['user-id'];
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    // Check if already exists for THIS user
    const query = { userId };
    const orConditions = [{ content, author }];

    if (id) orConditions.push({ id });
    if (_id) orConditions.push({ _id });

    query.$or = orConditions;

    const existing = await Quote.findOne(query);

    if (existing) {
      return res.status(200).json(existing);
    }

    const newQuote = new Quote({ userId, id, _id, content, author });
    await newQuote.save();

    // Increment totalSaved count in Stats (Helper)
    await UserStats.findOneAndUpdate(
      { userId },
      { $inc: { totalSaved: 1 }, updatedAt: Date.now() },
      { upsert: true }
    );

    res.status(201).json(newQuote);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get User Stats (Saved Count & Streak)
app.get('/api/user-stats', async (req, res) => {
  try {
    const userId = req.headers['user-id'];
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    // 1. Get Saved Count directly for accuracy
    const savedCount = await Quote.countDocuments({ userId });

    // 2. Get/Update Streak
    let stats = await UserStats.findOne({ userId });
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (!stats) {
      stats = await UserStats.create({
        userId,
        streakCount: 1,
        lastActiveDate: today,
        totalSaved: savedCount
      });
    } else {
      const lastDate = new Date(stats.lastActiveDate);
      lastDate.setHours(0, 0, 0, 0);

      const diffInDays = Math.floor((today - lastDate) / (1000 * 60 * 60 * 24));

      if (diffInDays === 1) {
        // Consecutive day!
        stats.streakCount += 1;
        stats.lastActiveDate = today;
        await stats.save();
      } else if (diffInDays > 1) {
        // Streak broken
        stats.streakCount = 1;
        stats.lastActiveDate = today;
        await stats.save();
      }
      // If diffInDays === 0, it's the same day, do nothing.
    }

    res.json({
      savedCount,
      streak: stats.streakCount
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete a favorite
app.delete('/api/favorites/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await Quote.deleteOne({ $or: [{ id }, { _id: id }] });
    res.json({ message: 'Quote deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Basic check
app.get('/', (req, res) => {
  res.send('AI Quote Generator Backend is running 🚀');
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('🔴 GLOBAL ERROR:', err.stack);
  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error',
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Server running on http://0.0.0.0:${PORT}`);
});
