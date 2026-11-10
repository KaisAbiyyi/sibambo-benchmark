# frozen_string_literal: true
# Regenerates apps/benchmark/tests/fixtures/producer/*.bomc.b64 from the REAL BOMC producer.
#   ruby tooling/test-fixtures/producer/regenerate.rb <path-to-sibambo-bom-engine-plugin> <out-dir>
# Recorded run: producer sibambo-bom-engine-plugin@43287787dffdba34f8e0d49735afe6ecec873da8, Ruby 3.3.6, input examples/model-eval-json-v1-small.json,
# BOMCWriter.write(profile: :exact | :visual) with default options. The fixtures are synthetic (no SketchUp model, no private data).
require 'json'
require 'base64'
plugin, out = ARGV
abort 'usage: regenerate.rb <plugin-repo> <out-dir>' unless plugin && out
require File.join(plugin, 'bom_engine', 'bomc_writer')
graph = JSON.parse(File.read(File.join(plugin, 'examples', 'model-eval-json-v1-small.json')), symbolize_names: true)
%i[exact visual].each do |profile|
  name = "small__SIBAMBO-BOMC__#{profile.to_s.upcase}.bomc"
  tmp = File.join(out, name)
  BOMEngine::BOMCWriter.write(tmp, graph, profile: profile)
  File.write("#{tmp}.b64", Base64.encode64(File.binread(tmp)))
  File.delete(tmp)
  puts "#{name}.b64"
end
