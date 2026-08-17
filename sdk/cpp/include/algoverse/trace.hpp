#pragma once
/**
 * AlgoVerse C++ educational Trace emitter.
 * Produces the same Trace IR JSON as Python / Java (v0.1 array or v0.2 structures).
 *
 * Students use algoverse::Vec / Stack / … wrappers — not arbitrary C++ AST rewrite.
 */

#include <fstream>
#include <initializer_list>
#include <sstream>
#include <string>
#include <vector>
#include <map>
#include <utility>

namespace algoverse {

inline std::string json_escape(const std::string& s) {
  std::ostringstream o;
  for (char c : s) {
    if (c == '"' || c == '\\') o << '\\' << c;
    else o << c;
  }
  return o.str();
}

class Trace {
 public:
  Trace(std::string algorithm, std::string language = "cpp")
      : algorithm_(std::move(algorithm)), language_(std::move(language)) {}

  void set_array_initial(const std::vector<int>& arr) {
    initial_array_ = arr;
    version_ = "0.1";
  }

  void set_stack_initial(const std::vector<int>& st) {
    initial_stack_ = st;
    version_ = "0.2";
  }

  void assign(const std::string& name, int value, const std::string& desc = "") {
    push("assign", "{\"name\":\"" + json_escape(name) + "\",\"value\":" + std::to_string(value) + "}", desc);
  }

  void write(int i, int value, const std::string& desc = "") {
    push("write", "{\"i\":" + std::to_string(i) + ",\"value\":" + std::to_string(value) + "}", desc);
  }

  void compare(int i, int j, const std::string& desc = "") {
    push("compare", "{\"i\":" + std::to_string(i) + ",\"j\":" + std::to_string(j) + "}", desc);
  }

  void swap(int i, int j, const std::string& desc = "") {
    push("swap", "{\"i\":" + std::to_string(i) + ",\"j\":" + std::to_string(j) + "}", desc);
  }

  void call(const std::string& frame, const std::string& phase = "") {
    std::string data = "{\"frame\":\"" + json_escape(frame) + "\"";
    if (!phase.empty()) data += ",\"phase\":\"" + json_escape(phase) + "\"";
    data += "}";
    push("call", data, "");
  }

  void return_(const std::string& frame) {
    push("return", "{\"frame\":\"" + json_escape(frame) + "\"}", "");
  }

  void struct_replace(const std::string& name, const std::vector<int>& values, const std::string& desc = "") {
    version_ = "0.2";
    std::ostringstream data;
    data << "{\"name\":\"" << json_escape(name) << "\",\"value\":[";
    for (size_t i = 0; i < values.size(); ++i) {
      if (i) data << ",";
      data << values[i];
    }
    data << "]}";
    push("struct", data.str(), desc);
  }

  void focus_index(int index, const std::string& structure = "array") {
    version_ = "0.2";
    push("focus",
         "{\"index\":" + std::to_string(index) + ",\"structure\":\"" + json_escape(structure) + "\"}",
         "");
  }

  std::string to_json() const {
    std::ostringstream o;
    o << "{\n  \"version\": \"" << version_ << "\",\n"
      << "  \"language\": \"" << json_escape(language_) << "\",\n"
      << "  \"algorithm\": \"" << json_escape(algorithm_) << "\",\n"
      << "  \"metadata\": {\n    \"initial\": {\n";
    if (version_ == "0.1" || !initial_array_.empty()) {
      o << "      \"array\": [";
      for (size_t i = 0; i < initial_array_.size(); ++i) {
        if (i) o << ", ";
        o << initial_array_[i];
      }
      o << "]";
      if (!initial_stack_.empty()) o << ",";
      o << "\n";
    }
    if (!initial_stack_.empty()) {
      o << "      \"stack\": [";
      for (size_t i = 0; i < initial_stack_.size(); ++i) {
        if (i) o << ", ";
        o << initial_stack_[i];
      }
      o << "]\n";
    }
    if (initial_array_.empty() && initial_stack_.empty()) {
      o << "      \"array\": []\n";
    }
    o << "    }\n  },\n  \"events\": [\n";
    for (size_t i = 0; i < events_.size(); ++i) {
      if (i) o << ",\n";
      o << events_[i];
    }
    o << "\n  ]\n}\n";
    return o.str();
  }

  void save(const std::string& path) const {
    std::ofstream out(path);
    out << to_json();
  }

 private:
  void push(const std::string& type, const std::string& data, const std::string& desc) {
    ++t_;
    std::ostringstream e;
    e << "    {\"type\":\"" << type << "\",\"timestamp\":" << t_ << ",\"data\":" << data;
    if (!desc.empty()) e << ",\"description\":\"" << json_escape(desc) << "\"";
    e << "}";
    events_.push_back(e.str());
  }

  std::string algorithm_;
  std::string language_;
  std::string version_ = "0.1";
  std::vector<int> initial_array_;
  std::vector<int> initial_stack_;
  std::vector<std::string> events_;
  int t_ = 0;
};

/** Educational vector that emits compare/swap/write into a Trace. */
class Vec {
 public:
  Vec(Trace& tr, std::vector<int> data) : tr_(tr), data_(std::move(data)) {
    tr_.set_array_initial(data_);
  }

  /** Allows `Vec a(tr, {5, 4, 3, 2});` — braced lists do not always convert to vector params. */
  Vec(Trace& tr, std::initializer_list<int> init) : Vec(tr, std::vector<int>(init)) {}

  int& operator[](size_t i) { return data_[i]; }
  const int& operator[](size_t i) const { return data_[i]; }
  size_t size() const { return data_.size(); }

  void compare_at(size_t i, size_t j) { tr_.compare(static_cast<int>(i), static_cast<int>(j)); }

  void swap_at(size_t i, size_t j) {
    std::swap(data_[i], data_[j]);
    tr_.swap(static_cast<int>(i), static_cast<int>(j));
  }

  void write_at(size_t i, int value) {
    data_[i] = value;
    tr_.write(static_cast<int>(i), value);
  }

  const std::vector<int>& data() const { return data_; }

 private:
  Trace& tr_;
  std::vector<int> data_;
};

class Stack {
 public:
  explicit Stack(Trace& tr) : tr_(tr) { tr_.set_stack_initial({}); }

  void push(int v) {
    data_.push_back(v);
    tr_.struct_replace("stack", data_, "Push");
  }

  int pop() {
    int v = data_.back();
    data_.pop_back();
    tr_.struct_replace("stack", data_, "Pop");
    return v;
  }

 private:
  Trace& tr_;
  std::vector<int> data_;
};

}  // namespace algoverse
