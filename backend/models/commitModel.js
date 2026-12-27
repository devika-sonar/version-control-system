const mongoose = require("mongoose");
const { Schema } = mongoose;

const CommitFileSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
    },
    hash: {
      type: String,
      required: true,
    },
  },
  { _id: false }
);

const CommitSchema = new Schema(
  {
    repository: {
      type: Schema.Types.ObjectId,
      ref: "Repository",
      required: true,
      index: true,
    },
    hash: {
      type: String,
      required: true,
      trim: true,
    },
    parent: {
      type: String,
      default: null,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    author: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    date: {
      type: Date,
      required: true,
    },
    fileCount: {
      type: Number,
      required: true,
      min: 0,
    },
    files: [CommitFileSchema],
  },
  { timestamps: true }
);

CommitSchema.index({ repository: 1, hash: 1 }, { unique: true });

const Commit = mongoose.model("Commit", CommitSchema);
module.exports = Commit;
