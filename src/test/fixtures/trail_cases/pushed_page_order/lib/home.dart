import 'a_details.dart';
import 'z_details.dart';
class HomePage extends StatelessWidget {
  const HomePage({super.key});
  Widget build(BuildContext context) => Column(children: [
    TextButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ADetailsPage())), child: Text('a')),
    TextButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ZDetailsPage())), child: Text('z')),
  ]);
}
class XPage extends StatelessWidget { const XPage({super.key}); Widget build(BuildContext c) => Container(); }
