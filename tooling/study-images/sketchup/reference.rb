# Takes the labelled SketchUp reference image of each study model. Run it by hand from SketchUp's Ruby Console:
#   load 'D:/.../reference.rb'
# Next to this file it needs shots.json and one COPY of each model named <model>.skp. It never saves a model.
require 'json'
require 'digest'

module SibamboStudyReference
  WIDTH = 1920
  HEIGHT = 1080
  INCH = 0.0254 # SketchUp's API counts in inches; the viewpoints are in metres with Y up.
  RENDERING = {
    'EdgeDisplayMode' => 0, 'DrawSilhouettes' => false, 'DrawDepthQue' => false, 'DrawLineEnds' => false, 'JitterEdges' => false, 'ExtendLines' => false,
    'RenderMode' => 2, 'Texture' => true, 'DrawHorizon' => false, 'DrawGround' => false, 'DisplayFog' => false, 'DisplayWatermarks' => false,
    'DisplaySketchAxes' => false, 'HideConstructionGeometry' => true, 'DisplaySectionPlanes' => false, 'AmbientOcclusion' => false
  }.freeze

  def self.to_sketchup(vector)
    x, y, z = vector
    [x, -z, y]
  end

  def self.set(options, name, value, ignored)
    options[name] = value
    ignored << name unless options[name] == value
  rescue StandardError
    ignored << name
  end

  def self.capture(folder, name, shot, out)
    file = File.join(folder, "#{name}.skp")
    raise "Missing #{file}" unless File.file?(file)
    raise "SketchUp did not open #{name}" unless Sketchup.open_file(file, with_status: true)

    model = Sketchup.active_model
    raise "SketchUp shows a different file than #{name}" unless File.expand_path(model.path).casecmp?(File.expand_path(file))

    ignored = []
    RENDERING.each { |key, value| set(model.rendering_options, key, value, ignored) }
    set(model.rendering_options, 'BackgroundColor', Sketchup::Color.new(237, 240, 242), []) # reads back as another object
    set(model.shadow_info, 'DisplayShadows', false, ignored)

    eye = Geom::Point3d.new(*to_sketchup(shot['position']).map { |value| value / INCH })
    target = Geom::Point3d.new(*to_sketchup(shot['target']).map { |value| value / INCH })
    camera = Sketchup::Camera.new(eye, target, Geom::Vector3d.new(*to_sketchup(shot['up'])), true, shot['fovY'])
    model.active_view.camera = [camera, 0.0]
    image = File.join(out, "#{name}__sketchup.png")
    raise "SketchUp did not write #{name}" unless model.active_view.write_image(filename: image, width: WIDTH, height: HEIGHT, antialias: true, transparent: false)

    used = model.active_view.camera
    { model: name, modelSha256: Digest::SHA256.file(file).hexdigest, imageSha256: Digest::SHA256.file(image).hexdigest, shot: shot,
      fov: used.fov, fovIsHeight: used.fov_is_height?, settingsNotApplied: ignored, sketchup: Sketchup.version }
  end

  def self.run(folder = __dir__)
    raise 'Save or close the open model first.' if Sketchup.active_model && Sketchup.active_model.modified?

    out = File.join(folder, 'images')
    Dir.mkdir(out) unless File.directory?(out)
    rows = JSON.parse(File.read(File.join(folder, 'shots.json'))).map do |name, shot|
      begin
        capture(folder, name, shot, out).tap { puts "#{name}: ok" }
      rescue StandardError => error
        puts "#{name}: FAILED #{error.message}"
        { model: name, error: error.message }
      end
    end
    File.write(File.join(out, 'receipt.json'), JSON.pretty_generate(rows))
    puts "#{rows.count { |row| !row.key?(:error) }} of #{rows.size} images in #{out}"
  end
end

SibamboStudyReference.run if defined?(Sketchup)
